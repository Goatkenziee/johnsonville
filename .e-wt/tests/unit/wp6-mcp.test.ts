/**
 * WP6: our MCP server through a real MCP client (SDK Streamable HTTP transport) whose
 * fetch is wired straight into the route handler — no network, same code path as prod.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { WorkerHandle } from "@/server/jobs/worker";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "wp6-mcp-"));
process.env.DATA_DIR = dataDir;
process.env.WORKER_MODE = "off";
process.env.APP_URL = "http://localhost:3998";

const USER = "usr_wp6mcp";
let apiKey = "";
let worker: WorkerHandle;
let handler: (req: Request) => Promise<Response>;

type Ctx = { params: Promise<{ transport: string }> };
type RouteHandler = (req: Request, ctx?: Ctx) => Promise<Response>;

async function connect(token: string | null): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost:3998/api/mcp/mcp"), {
    fetch: (url, init) => handler(new Request(url, init)),
    requestInit: token ? { headers: { authorization: `Bearer ${token}` } } : undefined,
  });
  const client = new Client({ name: "wp6-test", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

function textOf(result: unknown): string {
  const content = (result as { content: Array<{ type: string; text?: string }> }).content;
  return content.find((c) => c.type === "text")?.text ?? "";
}

beforeAll(async () => {
  const { boot } = await import("@/server/boot");
  await boot({ startWorker: false });
  const { db } = await import("@/server/db");
  const schema = await import("@/server/db/schema");
  await db.insert(schema.user).values({ id: USER, name: "MCP Tester", email: "mcp@example.com", emailVerified: true });
  const { ensureWallet } = await import("@/server/credits");
  await ensureWallet(USER);
  const { createApiKey } = await import("@/server/apikeys");
  apiKey = (await createApiKey(USER, "mcp tests")).key;
  const route = await import("@/app/api/mcp/[transport]/route");
  const post = route.POST as RouteHandler;
  handler = (req) => post(req, { params: Promise.resolve({ transport: "mcp" }) });
  const { startWorker } = await import("@/server/jobs/worker");
  worker = startWorker({ concurrency: 2, idleIntervalMs: 100 });
});

afterAll(async () => {
  await worker?.stop(5_000);
  const { closeDb } = await import("@/server/db");
  await closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe("MCP server", () => {
  it("rejects requests without a valid API key", async () => {
    const res = await handler(
      new Request("http://localhost:3998/api/mcp/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer evr_nope" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/Bearer/i);
  });

  it("lists every contract tool", async () => {
    const client = await connect(apiKey);
    const { tools } = await client.listTools();
    const { TOOL_NAMES } = await import("@/server/mcp-server");
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    const gen = tools.find((t) => t.name === "generate_image");
    expect(gen?.inputSchema.properties).toHaveProperty("prompt");
    await client.close();
  });

  it("generates an image end to end and returns resource links", async () => {
    const client = await connect(apiKey);
    const result = await client.callTool({ name: "generate_image", arguments: { prompt: "a lighthouse at dusk, film still", aspectRatio: "16:9", waitSeconds: 45 } });
    expect(result.isError).toBeFalsy();
    const body = JSON.parse(textOf(result)) as { id: string; status: string; outputs: Array<{ url: string; mime: string }> };
    expect(body.status).toBe("succeeded");
    expect(body.outputs.length).toBeGreaterThan(0);
    expect(body.outputs[0]!.url).toMatch(/^http:\/\/localhost:3998\/api\/files\//);
    const links = (result.content as Array<{ type: string; uri?: string }>).filter((c) => c.type === "resource_link");
    expect(links[0]?.uri).toBe(body.outputs[0]!.url);

    const got = await client.callTool({ name: "get_generation", arguments: { id: body.id } });
    expect(JSON.parse(textOf(got)).id).toBe(body.id);
    const list = await client.callTool({ name: "list_generations", arguments: { limit: 5 } });
    expect(JSON.parse(textOf(list)).items[0].id).toBe(body.id);
    await client.close();
  });

  it("reports tool errors as isError results", async () => {
    const client = await connect(apiKey);
    const bad = await client.callTool({ name: "generate_video", arguments: { prompt: "x", modelId: "no-such-model" } });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/Unknown model/);
    const missing = await client.callTool({ name: "get_production", arguments: { id: "prd_missing" } });
    expect(missing.isError).toBe(true);
    await client.close();
  });

  it("serves the catalog, estimates and presets", async () => {
    const client = await connect(apiKey);
    const models = JSON.parse(textOf(await client.callTool({ name: "list_models", arguments: { modality: "video" } }))) as { models: Array<{ id: string; modality: string }> };
    expect(models.models.length).toBeGreaterThan(3);
    expect(models.models.every((m) => m.modality === "video")).toBe(true);
    const est = JSON.parse(textOf(await client.callTool({ name: "estimate", arguments: { kind: "text-to-video", modelId: models.models[0]!.id, params: { durationSec: 5 } } })));
    expect(est.billing).toBe("mock");
    expect(est.credits).toBe(0);
    const presets = JSON.parse(textOf(await client.callTool({ name: "list_presets", arguments: { kind: "camera", limit: 5 } })));
    expect(presets.presets).toHaveLength(5);
    expect(presets.total).toBeGreaterThanOrEqual(60);
    await client.close();
  });

  it("creates, steers and controls a production", async () => {
    const client = await connect(apiKey);
    const created = JSON.parse(
      textOf(await client.callTool({ name: "create_production", arguments: { prompt: "A tiny robot learns to paint", targetEpisodeSeconds: 10, qualityTier: "draft" } })),
    ) as { id: string };
    expect(created.id).toMatch(/^prd_/);
    const steer = await client.callTool({ name: "steer_production", arguments: { id: created.id, message: "Make the ending hopeful" } });
    expect(steer.isError).toBeFalsy();
    const paused = JSON.parse(textOf(await client.callTool({ name: "control_production", arguments: { id: created.id, action: "pause" } })));
    expect(paused.status).toBe("paused");
    const state = JSON.parse(textOf(await client.callTool({ name: "get_production", arguments: { id: created.id } })));
    expect(state.id).toBe(created.id);
    expect(state.status).toBe("paused");
    await client.callTool({ name: "control_production", arguments: { id: created.id, action: "stop" } });
    await client.close();
  });
});
