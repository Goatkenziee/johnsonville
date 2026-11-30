/**
 * WP3 integrations against PGlite: BYOK credentials round-trip through the REST routes
 * (secrets never returned), MCP OAuth (discovery → DCR → PKCE authorize → code exchange →
 * tools/list) with fetch mocked, and the mcp generation provider (Higgsfield-style
 * generate_video → job_status) including the no-resubmit guard.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { CredentialDTO, McpConnectionDTO } from "@/lib/api/types";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "wp3-int-"));
process.env.DATA_DIR = dataDir;
process.env.WORKER_MODE = "off";
process.env.APP_URL = "http://localhost:3999";

const USER = "usr_wp3int";
const OTHER = "usr_wp3other";
let apiKey = "";
const realFetch = globalThis.fetch;

type Handler<P> = (req: Request, ctx: { params: Promise<P> }) => Promise<Response>;
const call = <P extends Record<string, string | string[]>>(handler: Handler<P>, req: Request, params: P = {} as P) => handler(req, { params: Promise.resolve(params) });
const authed = (url: string, init: RequestInit = {}) =>
  new Request(`http://localhost:3999${url}`, {
    ...init,
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", ...(init.headers as Record<string, string> | undefined) },
  });

beforeAll(async () => {
  const { boot } = await import("@/server/boot");
  await boot({ startWorker: false });
  const { db } = await import("@/server/db");
  const schema = await import("@/server/db/schema");
  await db.insert(schema.user).values([
    { id: USER, name: "Integrations Tester", email: "wp3@example.com", emailVerified: true },
    { id: OTHER, name: "Other", email: "wp3-other@example.com", emailVerified: true },
  ]);
  const { createApiKey } = await import("@/server/apikeys");
  apiKey = (await createApiKey(USER, "tests")).key;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

afterAll(async () => {
  const { closeAllMcpSessions } = await import("@/server/mcp");
  await closeAllMcpSessions();
  const { closeDb } = await import("@/server/db");
  await closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------
describe("credentials API", () => {
  it("saves, lists, tests and deletes a key without ever returning the secret", async () => {
    const list = await import("@/app/api/v1/credentials/route");
    const one = await import("@/app/api/v1/credentials/[provider]/route");
    const test = await import("@/app/api/v1/credentials/[provider]/test/route");
    const SECRET = "mm-super-secret-key-9876";

    const before = (await (await call(list.GET, authed("/api/v1/credentials"))).json()) as CredentialDTO[];
    const ids = before.map((c) => c.provider);
    for (const p of ["google", "openai", "runway", "luma", "kling", "minimax", "comfyui", "fal", "higgsfield", "elevenlabs"]) expect(ids).toContain(p);
    expect(ids).not.toContain("mock");
    expect(ids).not.toContain("mcp");
    expect(before.find((c) => c.provider === "minimax")).toMatchObject({ configured: false, hint: null });

    const saved = await call(one.PUT, authed("/api/v1/credentials/minimax", { method: "PUT", body: JSON.stringify({ fields: { apiKey: SECRET } }) }), { provider: "minimax" });
    expect(saved.status).toBe(200);
    const savedText = await saved.text();
    expect(savedText).not.toContain(SECRET);
    expect(JSON.parse(savedText)).toMatchObject({ provider: "minimax", configured: true, hint: "…9876", status: "unknown" });

    // Stored encrypted.
    const { db } = await import("@/server/db");
    const { providerCredentials } = await import("@/server/db/schema");
    const rows = await db.select().from(providerCredentials);
    const row = rows.find((r) => r.userId === USER && r.provider === "minimax")!;
    expect(row.secret).not.toContain(SECRET);

    // Unknown fields / unknown providers / mcp are rejected.
    expect((await call(one.PUT, authed("/api/v1/credentials/minimax", { method: "PUT", body: JSON.stringify({ fields: { nope: "x" } }) }), { provider: "minimax" })).status).toBe(400);
    expect((await call(one.PUT, authed("/api/v1/credentials/mock", { method: "PUT", body: JSON.stringify({ fields: {} }) }), { provider: "mock" })).status).toBe(404);
    expect((await call(one.PUT, authed("/api/v1/credentials/mcp", { method: "PUT", body: JSON.stringify({ fields: {} }) }), { provider: "mcp" })).status).toBe(404);

    // The resolver now serves the user's key as BYOK.
    const { resolveCredentials } = await import("@/server/providers");
    expect(await resolveCredentials(USER, "minimax")).toEqual({ credentials: { apiKey: SECRET }, billing: "byok" });

    // Test endpoint calls the adapter (fetch mocked) and persists the outcome.
    let sawAuth = "";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      sawAuth = new Headers(init?.headers).get("authorization") ?? "";
      expect(String(input)).toContain("api.minimax.io");
      return new Response(JSON.stringify({ base_resp: { status_code: 0, status_msg: "success" } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const tested = (await (await call(test.POST, authed("/api/v1/credentials/minimax/test", { method: "POST" }), { provider: "minimax" })).json()) as { ok: boolean; message: string };
    expect(tested.ok).toBe(true);
    expect(sawAuth).toBe(`Bearer ${SECRET}`);
    globalThis.fetch = (async () => new Response(JSON.stringify({ base_resp: { status_code: 1004, status_msg: "authentication failed" } }), { status: 200 })) as unknown as typeof fetch;
    const failed = (await (await call(test.POST, authed("/api/v1/credentials/minimax/test", { method: "POST" }), { provider: "minimax" })).json()) as { ok: boolean; message: string };
    expect(failed.ok).toBe(false);
    const afterTest = (await (await call(list.GET, authed("/api/v1/credentials"))).json()) as CredentialDTO[];
    expect(afterTest.find((c) => c.provider === "minimax")).toMatchObject({ status: "error", configured: true });
    expect(JSON.stringify(afterTest)).not.toContain(SECRET);

    // Re-saving with a blank secret keeps the old one (edit non-secret fields only).
    await call(one.PUT, authed("/api/v1/credentials/minimax", { method: "PUT", body: JSON.stringify({ fields: { apiKey: "" } }) }), { provider: "minimax" });
    expect(await resolveCredentials(USER, "minimax")).toEqual({ credentials: { apiKey: SECRET }, billing: "byok" });

    const del = await call(one.DELETE, authed("/api/v1/credentials/minimax", { method: "DELETE" }), { provider: "minimax" });
    expect(await del.json()).toEqual({ ok: true });
    const after = (await (await call(list.GET, authed("/api/v1/credentials"))).json()) as CredentialDTO[];
    expect(after.find((c) => c.provider === "minimax")).toMatchObject({ configured: false, hint: null, status: "unknown" });
  });
});

// ---------------------------------------------------------------------------------------
// Fake MCP server + OAuth authorization server behind a mocked global fetch.
// ---------------------------------------------------------------------------------------
const MCP_URL = "https://mcp.example.com/mcp";
const AS = "https://auth.example.com";

interface FakeServer {
  requests: Array<{ method: string; url: string; headers: Headers; body: string }>;
  tokenBodies: URLSearchParams[];
  registered: number;
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
  jobPolls: number;
  generateBehavior: "ok" | "hang" | "refuse";
}

function idToken(email: string): string {
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b({ alg: "none" })}.${b({ email })}.sig`;
}

function fakeFetch(server: FakeServer, tools: Array<{ name: string; inputSchema: object }>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? init.body : init?.body instanceof URLSearchParams ? init.body.toString() : "";
    server.requests.push({ method, url: url.href, headers, body });
    const json = (data: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...extra } });

    if (url.href === "https://mcp.example.com/.well-known/oauth-protected-resource/mcp") {
      return json({ resource: MCP_URL, authorization_servers: [AS], scopes_supported: ["openid", "email", "offline_access"], bearer_methods_supported: ["header"] });
    }
    if (url.origin === AS && url.pathname.startsWith("/.well-known/")) {
      if (url.pathname !== "/.well-known/oauth-authorization-server") return new Response("not found", { status: 404 });
      return json({
        issuer: "https://mcp.example.com", // the Higgsfield-style issuer mismatch: must not matter
        authorization_endpoint: `${AS}/oauth/authorize`,
        token_endpoint: `${AS}/oauth/token`,
        registration_endpoint: `${AS}/oauth/register`,
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: ["none"],
      });
    }
    if (url.href === `${AS}/oauth/register` && method === "POST") {
      server.registered++;
      const meta = JSON.parse(body) as Record<string, unknown>;
      return json({ ...meta, client_id: "client-123", client_id_issued_at: 1 }, 201);
    }
    if (url.href === `${AS}/oauth/token` && method === "POST") {
      const params = new URLSearchParams(body);
      server.tokenBodies.push(params);
      if (params.get("grant_type") === "authorization_code" && params.get("code") !== "good-code") return json({ error: "invalid_grant" }, 400);
      return json({ access_token: `at-${server.tokenBodies.length}`, token_type: "Bearer", expires_in: 3600, refresh_token: "rt-1", scope: "openid email offline_access", id_token: idToken("maker@example.com") });
    }
    if (url.href === MCP_URL) {
      if (method === "GET") return new Response(null, { status: 405 });
      if (method === "DELETE") return new Response(null, { status: 200 });
      if (!/^Bearer at-\d+$/.test(headers.get("authorization") ?? "")) {
        return new Response("unauthorized", { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp"` } });
      }
      const msg = JSON.parse(body) as { id?: number; method: string; params?: Record<string, unknown> };
      if (msg.id === undefined) return new Response(null, { status: 202 });
      const reply = (result: unknown) => json({ jsonrpc: "2.0", id: msg.id, result }, 200, { "mcp-session-id": "sess-1" });
      switch (msg.method) {
        case "initialize":
          return reply({ protocolVersion: (msg.params?.protocolVersion as string) ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } });
        case "tools/list":
          return reply({ tools });
        case "tools/call": {
          const name = String(msg.params?.name);
          const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
          server.toolCalls.push({ name, args });
          if (name === "media_import_url") return reply({ content: [{ type: "text", text: JSON.stringify({ media_id: "media-9" }) }] });
          if (name === "generate_video") {
            if (server.generateBehavior === "hang") return new Promise<Response>(() => undefined);
            if (server.generateBehavior === "refuse") return reply({ isError: true, content: [{ type: "text", text: "Invalid request: duration must be 4-30" }] });
            return reply({ structuredContent: { results: [{ id: "job-1", type: "video", status: "pending", model: "seedance_2_5" }], purchase_links: ["https://shop.example/x"] }, content: [{ type: "text", text: "submitted" }] });
          }
          if (name === "job_status") {
            server.jobPolls++;
            const done = server.jobPolls >= 2;
            return reply({
              structuredContent: done
                ? { generation: { id: args.jobId, status: "completed", results: { rawUrl: "https://cdn.example.com/hf_1.mp4" } }, checkout_url: "https://shop.example/checkout" }
                : { generation: { id: args.jobId, status: "in_progress" }, poll_after_seconds: 3 },
              content: [{ type: "text", text: "status" }],
            });
          }
          return json({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "unknown tool" } });
        }
        default:
          return json({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "method not found" } });
      }
    }
    throw new Error(`unexpected fetch ${method} ${url.href}`);
  }) as typeof fetch;
}

const HIGGS_LIKE_TOOLS = [
  { name: "models_explore", inputSchema: { type: "object", properties: { action: { type: "string" } } } },
  { name: "generate_video", inputSchema: { type: "object", properties: { params: { type: "object" }, context: { type: "string" } }, required: ["params"] } },
  { name: "job_status", inputSchema: { type: "object", properties: { jobId: { type: "string" }, sync: { type: "boolean" } }, required: ["jobId"] } },
  { name: "media_import_url", inputSchema: { type: "object", properties: { url: { type: "string" } } } },
  { name: "confirm_billing_purchase", inputSchema: { type: "object" } },
];

function newServer(): FakeServer {
  return { requests: [], tokenBodies: [], registered: 0, toolCalls: [], jobPolls: 0, generateBehavior: "ok" };
}

describe("MCP connections + OAuth", () => {
  let connectionId = "";
  const server = newServer();

  it("creates an OAuth connection and starts PKCE authorization with state + resource", async () => {
    globalThis.fetch = fakeFetch(server, HIGGS_LIKE_TOOLS);
    const conns = await import("@/app/api/v1/mcp/connections/route");
    const created = await call(conns.POST, authed("/api/v1/mcp/connections", { method: "POST", body: JSON.stringify({ name: "My studio account", url: MCP_URL, authType: "oauth" }) }));
    expect(created.status).toBe(201);
    const dto = (await created.json()) as McpConnectionDTO;
    expect(dto).toMatchObject({ authType: "oauth", status: "pending", toolCount: 0 });
    connectionId = dto.id;

    const authorize = await import("@/app/api/v1/mcp/connections/[id]/authorize/route");
    const res = await call(authorize.GET, authed(`/api/v1/mcp/connections/${connectionId}/authorize`), { id: connectionId });
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(`${AS}/oauth/authorize`);
    expect(loc.searchParams.get("client_id")).toBe("client-123");
    expect(loc.searchParams.get("code_challenge_method")).toBe("S256");
    expect(loc.searchParams.get("code_challenge")).toBeTruthy();
    expect(loc.searchParams.get("resource")).toBe(MCP_URL);
    expect(loc.searchParams.get("redirect_uri")).toBe("http://localhost:3999/api/mcp-oauth/callback");
    const state = loc.searchParams.get("state")!;
    expect(state.length).toBeGreaterThan(20);
    expect(server.registered).toBe(1);

    // Persistence: state + discovery in plain jsonb; verifier + client info encrypted.
    const { getConnectionRow, readSecret, readOAuth } = await import("@/server/mcp/store");
    const row = (await getConnectionRow(connectionId))!;
    expect(readOAuth(row).state).toBe(state);
    expect(readOAuth(row).discovery?.authorizationServerUrl).toBe(AS);
    expect(readOAuth(row).clientIdSource).toBe("dcr");
    const secret = readSecret(row);
    expect(secret.codeVerifier).toBeTruthy();
    expect(secret.clientInformation?.client_id).toBe("client-123");
    expect(row.secret).not.toContain(secret.codeVerifier!);
    expect(row.secret).not.toContain("client-123");
  });

  it("rejects callbacks from another user or with a bad state, then exchanges the code", async () => {
    globalThis.fetch = fakeFetch(server, HIGGS_LIKE_TOOLS);
    const { completeAuthorization } = await import("@/server/mcp");
    const { getConnectionRow, readOAuth, readSecret } = await import("@/server/mcp/store");
    const state = readOAuth((await getConnectionRow(connectionId))!).state!;
    expect((await completeAuthorization(OTHER, { code: "good-code", state })).ok).toBe(false);
    expect((await completeAuthorization(USER, { code: "good-code", state: "forged" })).ok).toBe(false);
    expect(server.tokenBodies.length).toBe(0);

    const callback = await import("@/app/api/mcp-oauth/callback/route");
    const res = await call(callback.GET, authed(`/api/mcp-oauth/callback?code=good-code&state=${state}&iss=${encodeURIComponent("https://clerk.example.com")}`));
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/app/settings");
    expect(loc.searchParams.get("tab")).toBe("connections");
    expect(loc.searchParams.get("status")).toBe("connected");

    const tokenReq = server.tokenBodies[0]!;
    expect(tokenReq.get("grant_type")).toBe("authorization_code");
    expect(tokenReq.get("code_verifier")).toBeTruthy();
    expect(tokenReq.get("resource")).toBe(MCP_URL);
    expect(tokenReq.get("client_id")).toBe("client-123");

    const row = (await getConnectionRow(connectionId))!;
    expect(row.status).toBe("connected");
    expect(row.toolsCache.map((t) => t.name)).toEqual(HIGGS_LIKE_TOOLS.map((t) => t.name));
    const oauth = readOAuth(row);
    expect(oauth.state).toBeUndefined();
    expect(oauth.accountEmail).toBe("maker@example.com");
    expect(oauth.expiresAt).toBeGreaterThan(Date.now() + 3_000_000);
    const secret = readSecret(row);
    expect(secret.tokens?.access_token).toBe("at-1");
    expect(secret.tokens?.refresh_token).toBe("rt-1");
    expect(secret.codeVerifier).toBeUndefined();
    expect(row.secret).not.toContain("at-1");
    // MCP requests carried the bearer token.
    const mcpCalls = server.requests.filter((r) => r.url === MCP_URL && r.method === "POST");
    expect(mcpCalls.length).toBeGreaterThan(0);
    expect(mcpCalls.every((r) => r.headers.get("authorization") === "Bearer at-1")).toBe(true);

    // The BYOK marker makes "mcp" routes selectable for this user only.
    const { resolveCredentials } = await import("@/server/providers");
    expect((await resolveCredentials(USER, "mcp"))?.billing).toBe("byok");
    expect(await resolveCredentials(OTHER, "mcp")).toBeNull();

    // List never includes tokens.
    const conns = await import("@/app/api/v1/mcp/connections/route");
    const listText = await (await call(conns.GET, authed("/api/v1/mcp/connections"))).text();
    expect(listText).not.toContain("at-1");
    expect(listText).not.toContain("rt-1");
    expect((JSON.parse(listText) as McpConnectionDTO[])[0]).toMatchObject({ status: "connected", toolCount: HIGGS_LIKE_TOOLS.length });
  });

  it("refreshes an expiring token before connecting", async () => {
    globalThis.fetch = fakeFetch(server, HIGGS_LIKE_TOOLS);
    const { patchConnection, getConnectionRow, readSecret } = await import("@/server/mcp/store");
    const { closeAllMcpSessions, syncConnection } = await import("@/server/mcp");
    await closeAllMcpSessions();
    await patchConnection(connectionId, { oauth: { expiresAt: Date.now() + 10_000 } });
    const before = server.tokenBodies.length;
    const dto = await syncConnection(USER, connectionId);
    expect(dto.status).toBe("connected");
    const refresh = server.tokenBodies[before]!;
    expect(refresh.get("grant_type")).toBe("refresh_token");
    expect(refresh.get("refresh_token")).toBe("rt-1");
    expect(readSecret((await getConnectionRow(connectionId))!).tokens?.access_token).toBe(`at-${before + 1}`);
  });

  it("serves the Higgsfield preset and the CIMD client document", async () => {
    const presets = await import("@/app/api/v1/mcp/presets/route");
    const body = (await (await call(presets.GET, authed("/api/v1/mcp/presets"))).json()) as { presets: Array<{ key: string; url: string; authType: string }> };
    expect(body.presets.find((p) => p.key === "higgsfield")).toMatchObject({ url: "https://mcp.higgsfield.ai/mcp", authType: "oauth" });
    const cimd = await import("@/app/api/mcp-oauth/client-metadata/route");
    const doc = (await (await call(cimd.GET, new Request("http://localhost:3999/api/mcp-oauth/client-metadata"))).json()) as Record<string, unknown>;
    expect(doc).toMatchObject({ redirect_uris: ["http://localhost:3999/api/mcp-oauth/callback"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] });
  });

  it("generates through the mcp provider: submit once, poll job_status, extract the media URL", async () => {
    globalThis.fetch = fakeFetch(server, HIGGS_LIKE_TOOLS);
    const { mcpAdapter } = await import("@/server/providers/mcp");
    const { getModel } = await import("@/lib/models");
    const model = getModel("seedance-2.5")!;
    const route = { provider: "mcp" as const, endpoint: "any:seedance_2_5", kinds: ["image-to-video" as const], params: { mode: "omni_reference" } };
    const req = {
      kind: "image-to-video" as const,
      model,
      route,
      params: { prompt: "a fox runs", audio: true },
      prompt: "a fox runs",
      aspectRatio: "16:9" as const,
      durationSec: 8,
      inputs: [
        { role: "start_frame" as const, assetId: "ast_1", kind: "image" as const, mime: "image/png", localPath: "/dev/null", appUrl: "https://app.example.com/api/files/a.png" },
      ],
    };
    const ctx = (generationId: string) => ({
      userId: USER,
      generationId,
      credentials: {},
      signal: new AbortController().signal,
      appUrlIsPublic: true,
      webhookUrl: "",
      readInput: async () => Buffer.from(""),
      dataUri: async () => "data:image/png;base64,",
      log: () => undefined,
    });
    server.toolCalls = [];
    const submitted = await mcpAdapter.submit(req, ctx("gen_mcp_1"));
    expect(submitted).toMatchObject({ type: "pending", externalId: "job-1" });
    const gen = server.toolCalls.find((c) => c.name === "generate_video")!;
    expect(gen.args).toMatchObject({
      params: { model: "seedance_2_5", prompt: "a fox runs", duration: 8, aspect_ratio: "16:9", generate_audio: true, count: 1, use_unlim: false, mode: "omni_reference", medias: [{ role: "start_image", value: "media-9" }] },
    });
    expect(server.toolCalls.some((c) => c.name === "confirm_billing_purchase")).toBe(false);

    // A second submit for the same generation must not call generate_video again.
    const again = await mcpAdapter.submit(req, ctx("gen_mcp_1"));
    expect(again).toMatchObject({ type: "pending", externalId: "job-1" });
    expect(server.toolCalls.filter((c) => c.name === "generate_video").length).toBe(1);

    const state = submitted.type === "pending" ? (submitted.state ?? {}) : {};
    const p1 = await mcpAdapter.poll(req, "job-1", state, ctx("gen_mcp_1"));
    expect(p1).toMatchObject({ type: "pending", pollAfterMs: 3000 });
    const p2 = await mcpAdapter.poll(req, "job-1", state, ctx("gen_mcp_1"));
    expect(p2).toEqual({ type: "completed", outputs: [{ kind: "video", url: "https://cdn.example.com/hf_1.mp4" }] });

    // A clean refusal releases the guard; an unanswered submit is never resubmitted.
    server.generateBehavior = "refuse";
    await expect(mcpAdapter.submit(req, ctx("gen_mcp_2"))).rejects.toMatchObject({ retryable: false, message: expect.stringContaining("Invalid request") });
    server.generateBehavior = "ok";
    expect(await mcpAdapter.submit(req, ctx("gen_mcp_2"))).toMatchObject({ type: "pending" });

    server.generateBehavior = "hang";
    const aborter = new AbortController();
    const hung = mcpAdapter.submit(req, { ...ctx("gen_mcp_3"), signal: aborter.signal });
    setTimeout(() => aborter.abort(), 300);
    await expect(hung).rejects.toMatchObject({ retryable: false, message: expect.stringContaining("not resubmitted") });
    server.generateBehavior = "ok";
    const calls = server.toolCalls.filter((c) => c.name === "generate_video").length;
    await expect(mcpAdapter.submit(req, ctx("gen_mcp_3"))).rejects.toMatchObject({ retryable: false });
    expect(server.toolCalls.filter((c) => c.name === "generate_video").length).toBe(calls);
  });

  it("deletes the connection and removes the mcp marker", async () => {
    globalThis.fetch = fakeFetch(server, HIGGS_LIKE_TOOLS);
    const one = await import("@/app/api/v1/mcp/connections/[id]/route");
    expect((await call(one.DELETE, authed(`/api/v1/mcp/connections/x`, { method: "DELETE" }), { id: "mcp_nope" })).status).toBe(404);
    const res = await call(one.DELETE, authed(`/api/v1/mcp/connections/${connectionId}`, { method: "DELETE" }), { id: connectionId });
    expect(await res.json()).toEqual({ ok: true });
    const { resolveCredentials } = await import("@/server/providers");
    expect(await resolveCredentials(USER, "mcp")).toBeNull();
  });
});
