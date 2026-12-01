import "server-only";
/**
 * MCP client sessions over Streamable HTTP (@modelcontextprotocol/sdk). One short-lived
 * pooled Client per connection (idle-closed after a minute) so job polling does not pay
 * an `initialize` round trip every few seconds. OAuth connections refresh tokens
 * proactively before expiry and reactively on 401 (inside the SDK transport); when the
 * refresh token is gone or rejected the connection is marked "error" so the UI asks the
 * user to reconnect.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError, auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { McpConnectionRow } from "@/server/db/schema";
import { appName } from "@/server/env";
import { DbOAuthProvider } from "./oauth-provider";
import { getConnectionRow, readSecret, setConnectionStatus } from "./store";

/** Per-request timeout (research 04 §6.1 recommends 120 s for Higgsfield). */
export const DEFAULT_TOOL_TIMEOUT_MS = 120_000;
const CONNECT_TIMEOUT_MS = 30_000;
const IDLE_CLOSE_MS = 60_000;
/** Refresh an access token this long before it expires. */
const REFRESH_SKEW_MS = 90_000;

export class McpAuthRequiredError extends Error {
  constructor(message = "This MCP server needs you to sign in again (Settings → Connections → Reconnect).") {
    super(message);
    this.name = "McpAuthRequiredError";
  }
}

interface Pooled {
  client: Client;
  transport: StreamableHTTPClientTransport;
  timer?: ReturnType<typeof setTimeout>;
  busy: number;
}

const g = globalThis as unknown as { __everreelMcpPool?: Map<string, Promise<Pooled>>; __everreelMcpRefresh?: Map<string, Promise<void>> };
const pool = (g.__everreelMcpPool ??= new Map());
const refreshing = (g.__everreelMcpRefresh ??= new Map());

/** Refresh an OAuth token ahead of expiry; one refresh per connection at a time. */
async function ensureFreshToken(row: McpConnectionRow, provider: DbOAuthProvider): Promise<void> {
  const exp = provider.expiresAt;
  if (!exp || exp - Date.now() > REFRESH_SKEW_MS) return;
  if (!provider.hasRefreshToken) return; // let the server decide; a 401 marks it for reconnect
  let p = refreshing.get(row.id);
  if (!p) {
    p = (async () => {
      const result = await auth(provider, { serverUrl: row.url });
      if (result !== "AUTHORIZED") throw new McpAuthRequiredError();
    })().finally(() => refreshing.delete(row.id));
    refreshing.set(row.id, p);
  }
  await p;
}

async function openSession(row: McpConnectionRow): Promise<Pooled> {
  let authProvider: DbOAuthProvider | undefined;
  const headers: Record<string, string> = {};
  if (row.authType === "bearer") {
    const token = readSecret(row).bearerToken;
    if (!token) throw new McpAuthRequiredError("No bearer token saved for this MCP server.");
    headers.authorization = `Bearer ${token}`;
  } else if (row.authType === "oauth") {
    authProvider = await DbOAuthProvider.load(row.id);
    if (!authProvider.tokens()) throw new McpAuthRequiredError("This MCP server isn't authorized yet — click Connect to sign in.");
    await ensureFreshToken(row, authProvider);
  }
  const transport = new StreamableHTTPClientTransport(new URL(row.url), {
    ...(authProvider ? { authProvider } : {}),
    requestInit: { headers },
  });
  const client = new Client({ name: `${appName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-studio`, version: "1.0.0" }, { capabilities: {} });
  try {
    await client.connect(transport, { timeout: CONNECT_TIMEOUT_MS });
  } catch (err) {
    await client.close().catch(() => undefined);
    throw normalizeError(err);
  }
  return { client, transport, busy: 0 };
}

function normalizeError(err: unknown): Error {
  if (err instanceof McpAuthRequiredError) return err;
  if (err instanceof UnauthorizedError) return new McpAuthRequiredError();
  const status = (err as { code?: unknown }).code;
  if (status === 401 || status === 403) return new McpAuthRequiredError();
  return err instanceof Error ? err : new Error(String(err));
}

/** Close and forget the pooled session of one connection. */
export async function closeMcpSession(id: string): Promise<void> {
  const entry = pool.get(id);
  pool.delete(id);
  if (!entry) return;
  try {
    const s = await entry;
    if (s.timer) clearTimeout(s.timer);
    await s.client.close();
  } catch {
    /* already broken */
  }
}

/** Close every pooled session (tests / shutdown). */
export async function closeAllMcpSessions(): Promise<void> {
  await Promise.all([...pool.keys()].map((id) => closeMcpSession(id)));
}

/**
 * Run `fn` with a connected Client for the connection. Errors that look like a broken
 * session drop it from the pool. Auth failures flip the connection to status "error".
 */
export async function withMcpClient<T>(connectionId: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const row = await getConnectionRow(connectionId);
  if (!row) throw new Error("MCP connection not found");
  let entry = pool.get(row.id);
  if (!entry) {
    entry = openSession(row);
    pool.set(row.id, entry);
    entry.catch(() => pool.delete(row.id));
  }
  let session: Pooled;
  try {
    session = await entry;
  } catch (err) {
    const e = normalizeError(err);
    if (e instanceof McpAuthRequiredError) await setConnectionStatus(row.id, "error", e.message);
    throw e;
  }
  if (session.timer) clearTimeout(session.timer);
  session.busy++;
  try {
    return await fn(session.client);
  } catch (err) {
    const e = normalizeError(err);
    await closeMcpSession(row.id);
    if (e instanceof McpAuthRequiredError) await setConnectionStatus(row.id, "error", e.message);
    throw e;
  } finally {
    session.busy--;
    if (session.busy === 0 && pool.get(row.id) === entry) {
      session.timer = setTimeout(() => void closeMcpSession(row.id), IDLE_CLOSE_MS);
      session.timer.unref?.();
    }
  }
}

/** tools/list with pagination (Higgsfield's list is paginated by nextCursor). */
export async function listAllTools(connectionId: string, maxPages = 20): Promise<Tool[]> {
  return withMcpClient(connectionId, async (client) => {
    const tools: Tool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const res = await client.listTools(cursor ? { cursor } : undefined, { timeout: DEFAULT_TOOL_TIMEOUT_MS });
      tools.push(...res.tools);
      cursor = res.nextCursor;
      if (!cursor) break;
    }
    return tools;
  });
}

export interface CallToolOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Call one tool. Never retried here: generation tools are not idempotent, so the caller
 * decides what a failure means (see the mcp provider's submit guard).
 */
export async function callMcpTool(
  connectionId: string,
  name: string,
  args: Record<string, unknown>,
  opts: CallToolOptions = {},
): Promise<CallToolResult> {
  const timeout = opts.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
  return withMcpClient(connectionId, async (client) => {
    const res = await client.callTool({ name, arguments: args }, undefined, {
      timeout,
      maxTotalTimeout: timeout,
      resetTimeoutOnProgress: true,
      ...(opts.signal ? { signal: opts.signal } : {}),
    });
    return res as CallToolResult;
  });
}

/**
 * Parse a tool result into JSON: structuredContent first, else the first text block that
 * parses as JSON, else `{ text }` with the concatenated text.
 */
export function toolResultJson(res: CallToolResult): Record<string, unknown> {
  if (res.structuredContent && typeof res.structuredContent === "object") return res.structuredContent as Record<string, unknown>;
  const texts: string[] = [];
  for (const block of res.content ?? []) {
    if (block.type === "text") {
      texts.push(block.text);
      const t = block.text.trim();
      if (t.startsWith("{") || t.startsWith("[")) {
        try {
          const parsed = JSON.parse(t) as unknown;
          return Array.isArray(parsed) ? { items: parsed } : (parsed as Record<string, unknown>);
        } catch {
          /* not JSON */
        }
      }
    }
  }
  return { text: texts.join("\n") };
}

/** Plain text of a result (for error messages). */
export function toolResultText(res: CallToolResult): string {
  return (res.content ?? [])
    .map((b) => (b.type === "text" ? b.text : ""))
    .filter(Boolean)
    .join("\n")
    .slice(0, 1000);
}
