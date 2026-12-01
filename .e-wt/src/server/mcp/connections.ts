import "server-only";
/**
 * MCP connection lifecycle: create (none / bearer / OAuth), authorize (302 to the
 * provider), OAuth callback (code exchange), sync (tools/list → toolsCache), delete.
 * Keeps a marker provider_credentials row (provider "mcp") per user while at least one
 * connected server is enabled for generation, so the provider registry's route selection
 * treats "mcp" routes as usable for that user (billing "byok": the user's own account).
 */
import net from "node:net";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { db } from "@/server/db";
import { mcpConnections, providerCredentials, type McpConnectionRow } from "@/server/db/schema";
import { isProduction } from "@/server/env";
import { HttpError, badRequest, notFound } from "@/server/http";
import { encryptJson } from "@/server/security/crypto";
import { newId } from "@/lib/ids";
import type { McpConnectionDTO } from "@/lib/api/types";
import { closeMcpSession, listAllTools } from "./client";
import { DbOAuthProvider, OAUTH_STATE_TTL_MS } from "./oauth-provider";
import { getMcpPreset, presetForUrl } from "./presets";
import { patchConnection, readOAuth, setConnectionStatus } from "./store";

export const createConnectionSchema = z
  .object({
    preset: z.string().max(60).optional(),
    name: z.string().trim().min(1).max(80).optional(),
    url: z.string().trim().max(2000).optional(),
    authType: z.enum(["none", "bearer", "oauth"]).optional(),
    bearerToken: z.string().trim().min(1).max(10_000).optional(),
    useForGeneration: z.boolean().optional(),
  })
  .refine((v) => v.preset || (v.name && v.url), { message: "Give a preset or a name and URL" });
export type CreateConnectionInput = z.infer<typeof createConnectionSchema>;

export const updateConnectionSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  useForGeneration: z.boolean().optional(),
  bearerToken: z.string().trim().min(1).max(10_000).optional(),
});

const MAX_CONNECTIONS = 20;
/** Tool schemas above this size are not cached (Higgsfield's widget tools are ~72 KB). */
const MAX_SCHEMA_CHARS = 24_000;

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h === "0.0.0.0" || /\.(localhost|local|internal|lan|home)$/.test(h)) return true;
  const v = net.isIP(h);
  if (v === 4) {
    const [a = 0, b = 0] = h.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (v === 6) return h === "::1" || h === "::" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80") || h.startsWith("::ffff:");
  return false;
}

/**
 * Server URLs must be http(s). In production they must be HTTPS public hosts (the app
 * fetches them server-side, so private targets would be an SSRF vector).
 */
export function validateServerUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw badRequest("Enter a valid MCP server URL, e.g. https://example.com/mcp");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw badRequest("MCP server URLs must start with https://");
  if (url.username || url.password) throw badRequest("Don't put credentials in the URL; use a bearer token instead");
  if (isProduction) {
    if (url.protocol !== "https:") throw badRequest("MCP server URLs must use https://");
    if (isPrivateHost(url.hostname)) throw badRequest("MCP servers on private or local addresses aren't allowed");
  }
  url.hash = "";
  return url.toString();
}

export function toConnectionDTO(row: McpConnectionRow): McpConnectionDTO {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    authType: row.authType,
    status: row.status,
    statusMessage: row.statusMessage,
    toolCount: row.toolsCache.length,
    tools: row.toolsCache.map((t) => ({ name: t.name, ...(t.description ? { description: t.description.slice(0, 300) } : {}) })),
    useForGeneration: row.useForGeneration,
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listConnections(userId: string): Promise<McpConnectionDTO[]> {
  const rows = await db.select().from(mcpConnections).where(eq(mcpConnections.userId, userId)).orderBy(desc(mcpConnections.createdAt));
  return rows.map(toConnectionDTO);
}

/** Load a connection owned by the user (404 otherwise — never leak other users' ids). */
export async function getOwnedConnection(userId: string, id: string): Promise<McpConnectionRow> {
  const [row] = await db
    .select()
    .from(mcpConnections)
    .where(and(eq(mcpConnections.id, id), eq(mcpConnections.userId, userId)))
    .limit(1);
  if (!row) throw notFound("MCP connection");
  return row;
}

/** Connected, generation-enabled servers of a user (used by the mcp provider adapter). */
export async function generationConnections(userId: string): Promise<McpConnectionRow[]> {
  return db
    .select()
    .from(mcpConnections)
    .where(and(eq(mcpConnections.userId, userId), eq(mcpConnections.status, "connected"), eq(mcpConnections.useForGeneration, true)))
    .orderBy(desc(mcpConnections.createdAt));
}

/** Keep the "mcp" BYOK marker row in sync with the user's usable connections. */
export async function syncMcpCredentialMarker(userId: string): Promise<void> {
  const usable = await generationConnections(userId);
  if (!usable.length) {
    await db.delete(providerCredentials).where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, "mcp")));
    return;
  }
  const hint = usable.length === 1 ? usable[0]!.name.slice(0, 60) : `${usable.length} servers`;
  const secret = encryptJson({ mode: "connections" });
  await db
    .insert(providerCredentials)
    .values({ id: newId("crd"), userId, provider: "mcp", secret, hint, label: "MCP connections", status: "ok" })
    .onConflictDoUpdate({
      target: [providerCredentials.userId, providerCredentials.provider],
      set: { hint, status: "ok", statusMessage: null, updatedAt: sql`now()` },
    });
}

export async function createConnection(userId: string, input: CreateConnectionInput): Promise<McpConnectionDTO> {
  const preset = input.preset ? getMcpPreset(input.preset) : undefined;
  if (input.preset && !preset) throw badRequest(`Unknown MCP preset "${input.preset}"`);
  const url = validateServerUrl(input.url ?? preset!.url);
  const name = input.name ?? preset!.name;
  const authType = input.authType ?? preset?.authType ?? "none";
  if (authType === "bearer" && !input.bearerToken) throw badRequest("A bearer token is required for this connection");
  const [{ count } = { count: 0 }] = await db.select({ count: sql<number>`count(*)::int` }).from(mcpConnections).where(eq(mcpConnections.userId, userId));
  if (Number(count) >= MAX_CONNECTIONS) throw new HttpError(409, `You can connect up to ${MAX_CONNECTIONS} MCP servers`, "limit_reached");
  const existing = await db
    .select({ id: mcpConnections.id })
    .from(mcpConnections)
    .where(and(eq(mcpConnections.userId, userId), eq(mcpConnections.url, url)))
    .limit(1);
  if (existing.length) throw new HttpError(409, "This MCP server is already connected", "already_exists");
  const id = newId("mcp");
  const matched = preset ?? presetForUrl(url);
  await db.insert(mcpConnections).values({
    id,
    userId,
    name,
    url,
    authType,
    secret: authType === "bearer" ? encryptJson({ bearerToken: input.bearerToken }) : null,
    oauth: matched ? { preset: matched.key } : {},
    status: "pending",
    statusMessage: authType === "oauth" ? "Sign in to finish connecting" : null,
    useForGeneration: input.useForGeneration ?? true,
  });
  // Non-OAuth servers can be verified right away; OAuth waits for the authorize redirect.
  if (authType !== "oauth") return syncConnection(userId, id);
  return toConnectionDTO(await getOwnedConnection(userId, id));
}

export async function updateConnection(userId: string, id: string, input: z.infer<typeof updateConnectionSchema>): Promise<McpConnectionDTO> {
  const row = await getOwnedConnection(userId, id);
  const set: Partial<typeof mcpConnections.$inferInsert> = {};
  if (input.name) set.name = input.name;
  if (input.useForGeneration !== undefined) set.useForGeneration = input.useForGeneration;
  if (Object.keys(set).length) await db.update(mcpConnections).set({ ...set, updatedAt: sql`now()` }).where(eq(mcpConnections.id, row.id));
  if (input.bearerToken) {
    if (row.authType !== "bearer") throw badRequest("This connection doesn't use a bearer token");
    await patchConnection(row.id, { secret: { bearerToken: input.bearerToken } });
    return syncConnection(userId, id);
  }
  await syncMcpCredentialMarker(userId);
  return toConnectionDTO(await getOwnedConnection(userId, id));
}

export async function deleteConnection(userId: string, id: string): Promise<void> {
  const row = await getOwnedConnection(userId, id);
  await db.delete(mcpConnections).where(eq(mcpConnections.id, row.id));
  await closeMcpSession(row.id).catch(() => undefined);
  await syncMcpCredentialMarker(userId);
}

function cacheTools(tools: Tool[]): McpConnectionRow["toolsCache"] {
  return tools.map((t) => {
    const schemaText = t.inputSchema ? JSON.stringify(t.inputSchema) : "";
    return {
      name: t.name,
      ...(t.description ? { description: t.description.slice(0, 2000) } : {}),
      ...(schemaText && schemaText.length <= MAX_SCHEMA_CHARS ? { inputSchema: t.inputSchema } : {}),
    };
  });
}

/** Connect, list tools into toolsCache and mark connected (or error with the reason). */
export async function syncConnection(userId: string, id: string): Promise<McpConnectionDTO> {
  const row = await getOwnedConnection(userId, id);
  try {
    const tools = await listAllTools(row.id);
    await db
      .update(mcpConnections)
      .set({ toolsCache: cacheTools(tools), status: "connected", statusMessage: null, lastSyncedAt: new Date(), updatedAt: sql`now()` })
      .where(eq(mcpConnections.id, row.id));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await setConnectionStatus(row.id, "error", `Couldn't reach the server: ${message}`);
  }
  await syncMcpCredentialMarker(userId);
  return toConnectionDTO(await getOwnedConnection(userId, id));
}

/**
 * Start (or silently refresh) OAuth for a connection. Returns the URL to 302 to: the
 * provider's authorization page, or null when existing tokens were refreshed and the
 * connection is ready.
 */
export async function beginAuthorization(userId: string, id: string): Promise<URL | null> {
  const row = await getOwnedConnection(userId, id);
  if (row.authType !== "oauth") throw badRequest("This connection doesn't use OAuth");
  const provider = await DbOAuthProvider.load(row.id);
  let result: "AUTHORIZED" | "REDIRECT";
  try {
    result = await auth(provider, { serverUrl: row.url });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await setConnectionStatus(row.id, "error", `Authorization setup failed: ${message}`);
    throw new HttpError(502, `Couldn't start sign-in with this server: ${message}`, "oauth_discovery_failed");
  }
  if (result === "AUTHORIZED") {
    await syncConnection(userId, id);
    return null;
  }
  if (!provider.pendingAuthorizationUrl) throw new HttpError(502, "The server didn't return an authorization URL", "oauth_failed");
  await setConnectionStatus(row.id, "pending", "Waiting for you to approve access");
  return provider.pendingAuthorizationUrl;
}

export interface CallbackOutcome {
  connectionId: string | null;
  ok: boolean;
  message: string;
}

/**
 * OAuth redirect target: find the connection by `state`, check it belongs to the signed-in
 * user and is fresh, exchange the code (PKCE + resource), then sync tools. The callback's
 * `iss` is deliberately not enforced (research 04 §6.2 issuer quirk).
 */
export async function completeAuthorization(
  userId: string,
  params: { code?: string | null; state?: string | null; error?: string | null; errorDescription?: string | null },
): Promise<CallbackOutcome> {
  if (!params.state) return { connectionId: null, ok: false, message: "Missing state parameter" };
  const [row] = await db
    .select()
    .from(mcpConnections)
    .where(and(eq(mcpConnections.userId, userId), sql`${mcpConnections.oauth}->>'state' = ${params.state}`))
    .limit(1);
  if (!row) return { connectionId: null, ok: false, message: "This sign-in link is invalid or was already used" };
  const issuedAt = readOAuth(row).stateIssuedAt ?? 0;
  const provider = await DbOAuthProvider.load(row.id);
  if (params.error) {
    await provider.clearPendingAuthorization();
    const message = params.error === "access_denied" ? "Access was denied" : `Authorization failed: ${params.errorDescription ?? params.error}`;
    await setConnectionStatus(row.id, "error", message);
    return { connectionId: row.id, ok: false, message };
  }
  if (Date.now() - issuedAt > OAUTH_STATE_TTL_MS) {
    await provider.clearPendingAuthorization();
    await setConnectionStatus(row.id, "error", "Sign-in took too long; try again");
    return { connectionId: row.id, ok: false, message: "Sign-in expired" };
  }
  if (!params.code) return { connectionId: row.id, ok: false, message: "Missing authorization code" };
  try {
    const result = await auth(provider, { serverUrl: row.url, authorizationCode: params.code });
    if (result !== "AUTHORIZED") throw new Error("token exchange did not complete");
  } catch (err) {
    const message = `Token exchange failed: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500);
    await provider.clearPendingAuthorization();
    await setConnectionStatus(row.id, "error", message);
    return { connectionId: row.id, ok: false, message };
  }
  await provider.clearPendingAuthorization();
  const dto = await syncConnection(userId, row.id);
  return { connectionId: row.id, ok: dto.status === "connected", message: dto.statusMessage ?? "Connected" };
}
