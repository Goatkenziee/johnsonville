/**
 * WP1 route handlers: signed files (+Range), SSE events, provider webhooks and the REST
 * endpoints, called directly with Request objects (API-key auth).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AssetDTO, GenerationDTO, MeDTO, ModelSummaryDTO, Paginated, VoicesDTO } from "@/lib/api/types";
import type { WorkerHandle } from "@/server/jobs/worker";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "wp1-routes-"));
process.env.DATA_DIR = dataDir;
process.env.WORKER_MODE = "off";
process.env.MAX_UPLOAD_MB = "1";
process.env.APP_URL = "http://localhost:3999";

const USER = "usr_wp1routes";
let apiKey = "";
let worker: WorkerHandle;
let png: Buffer;

type Handler<P> = (req: Request, ctx: { params: Promise<P> }) => Promise<Response>;
const call = <P extends Record<string, string | string[]>>(handler: Handler<P>, req: Request, params: P = {} as P) => handler(req, { params: Promise.resolve(params) });
const authed = (url: string, init: RequestInit = {}) =>
  new Request(`http://localhost:3999${url}`, { ...init, headers: { authorization: `Bearer ${apiKey}`, ...(init.headers as Record<string, string> | undefined) } });

beforeAll(async () => {
  const { boot } = await import("@/server/boot");
  await boot({ startWorker: false });
  const { db } = await import("@/server/db");
  const schema = await import("@/server/db/schema");
  await db.insert(schema.user).values({ id: USER, name: "Route Tester", email: "routes@example.com", emailVerified: true });
  const { ensureWallet } = await import("@/server/credits");
  await ensureWallet(USER);
  const { createApiKey } = await import("@/server/apikeys");
  apiKey = (await createApiKey(USER, "tests")).key;
  const sharp = (await import("sharp")).default;
  png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#cc3366" } }).png().toBuffer();
  const { startWorker } = await import("@/server/jobs/worker");
  worker = startWorker({ concurrency: 2, idleIntervalMs: 100 });
});

afterAll(async () => {
  await worker?.stop(5_000);
  const { closeDb } = await import("@/server/db");
  await closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe("GET /api/files/[...key]", () => {
  it("serves signed files with Range support and rejects bad / expired signatures", async () => {
    const { GET, HEAD } = await import("@/app/api/files/[...key]/route");
    const { createAssetFromBuffer, toAssetDTO } = await import("@/server/assets");
    const bytes = Buffer.from("0123456789abcdefghij");
    const asset = await createAssetFromBuffer(bytes, { userId: USER, kind: "document", mime: "text/plain", source: "upload" });
    const { url } = await toAssetDTO(asset);
    const u = new URL(url);
    const key = u.pathname.replace(/^\/api\/files\//, "").split("/");

    const full = await call(GET, new Request(url), { key });
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("text/plain");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("cache-control")).toMatch(/max-age=\d+/);
    expect(Buffer.from(await full.arrayBuffer()).equals(bytes)).toBe(true);

    const part = await call(GET, new Request(url, { headers: { range: "bytes=2-5" } }), { key });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 2-5/${bytes.length}`);
    expect(await part.text()).toBe("2345");

    const suffix = await call(GET, new Request(url, { headers: { range: "bytes=-3" } }), { key });
    expect(await suffix.text()).toBe("hij");
    const open = await call(GET, new Request(url, { headers: { range: "bytes=18-" } }), { key });
    expect(await open.text()).toBe("ij");
    const bad = await call(GET, new Request(url, { headers: { range: "bytes=50-60" } }), { key });
    expect(bad.status).toBe(416);
    expect(bad.headers.get("content-range")).toBe(`bytes */${bytes.length}`);

    const head = await call(HEAD, new Request(url, { method: "HEAD" }), { key });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe(String(bytes.length));

    const tampered = new URL(url);
    tampered.searchParams.set("sig", "x".repeat(43));
    expect((await call(GET, new Request(tampered), { key })).status).toBe(403);
    const other = new URL(url);
    expect((await call(GET, new Request(other), { key: [...key.slice(0, -1), "other.txt"] })).status).toBe(403);
    const { fileUrlSignature } = await import("@/server/storage/local");
    const past = Math.floor(Date.now() / 1000) - 60;
    const expired = new URL(url);
    expired.searchParams.set("exp", String(past));
    expired.searchParams.set("sig", fileUrlSignature(key.join("/"), past));
    const exp = await call(GET, new Request(expired), { key });
    expect(exp.status).toBe(403);
    expect(await exp.text()).toMatch(/expired/);
    expect((await call(GET, new Request(url), { key: ["..", "etc", "passwd"] })).status).toBe(404);
  });
});

describe("GET /api/events (SSE)", () => {
  it("streams the user's events with an initial retry hint and stops on abort", async () => {
    const { GET } = await import("@/app/api/events/route");
    const { publish } = await import("@/server/events/bus");
    const abort = new AbortController();
    const res = await call(GET, authed("/api/events", { signal: abort.signal }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const first = decoder.decode((await reader.read()).value);
    expect(first).toContain("retry: 3000");

    publish({ type: "generation.updated", userId: "usr_someone_else", id: "gen_other", data: { status: "running" } });
    publish({ type: "generation.updated", userId: USER, id: "gen_mine", data: { status: "succeeded" } });
    const chunk = decoder.decode((await reader.read()).value);
    expect(chunk.startsWith("data: ")).toBe(true);
    const event = JSON.parse(chunk.slice(6).trim()) as { id: string; type: string; data: { status: string } };
    expect(event).toMatchObject({ id: "gen_mine", type: "generation.updated", data: { status: "succeeded" } });

    abort.abort();
    const end = await Promise.race([reader.read(), new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 2000))]);
    expect(end).not.toBe("timeout");
    if (end !== "timeout") expect(end.done).toBe(true);
  });

  it("requires authentication", async () => {
    const { GET } = await import("@/app/api/events/route");
    const res = await call(GET, new Request("http://localhost:3999/api/events"));
    expect(res.status).toBe(401);
  });
});

describe("webhooks", () => {
  it("wakes the signed job and rejects bad signatures", async () => {
    const { POST } = await import("@/app/api/webhooks/fal/route");
    const { enqueue, getJob } = await import("@/server/jobs/queue");
    const { webhookUrlFor } = await import("@/server/generation");
    const { db } = await import("@/server/db");
    const { jobs } = await import("@/server/db/schema");
    const { eq } = await import("drizzle-orm");
    // A parked generation.run job (unknown generation => the handler finishes it as a no-op).
    const job = await enqueue("generation.run", { generationId: "gen_missing" }, { delayMs: 3_600_000 });
    await db.update(jobs).set({ status: "waiting" }).where(eq(jobs.id, job.id));
    const url = webhookUrlFor("fal", job.id);
    expect(url.startsWith("http://localhost:3999/api/webhooks/fal?job=")).toBe(true);

    const bad = await POST(new Request(url.replace(/sig=[^&]+/, "sig=nope"), { method: "POST", body: "{}" }));
    expect(bad.status).toBe(401);
    const ok = await POST(new Request(url, { method: "POST", body: JSON.stringify({ status: "OK" }) }));
    expect(ok.status).toBe(200);
    const woken = await getJob(job.id);
    expect(woken!.runAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });
});

describe("REST API", () => {
  it("me, models, presets", async () => {
    const me = (await (await call((await import("@/app/api/v1/me/route")).GET, authed("/api/v1/me"))).json()) as MeDTO;
    expect(me.user.id).toBe(USER);
    expect(me.wallet.balance).toBe(500);
    expect(me.mockMode).toBe("always");
    expect(me.llm).toBe(false);
    expect(Array.isArray(me.providers)).toBe(true);

    const models = (await (await call((await import("@/app/api/v1/models/route")).GET, authed("/api/v1/models?kind=text-to-video"))).json()) as { models: ModelSummaryDTO[] };
    expect(models.models.length).toBeGreaterThan(0);
    for (const m of models.models) {
      expect(m.kinds).toContain("text-to-video");
      expect(m).toMatchObject({ available: true, billing: "mock" });
      expect("routes" in m).toBe(false);
    }
    const presets = await (await call((await import("@/app/api/v1/presets/route")).GET, authed("/api/v1/presets?kind=camera"))).json();
    expect(presets.presets.every((p: { kind: string }) => p.kind === "camera")).toBe(true);
    expect(Array.isArray(presets.apps)).toBe(true);
    const badQuery = await call((await import("@/app/api/v1/models/route")).GET, authed("/api/v1/models?kind=nope"));
    expect(badQuery.status).toBe(400);
  });

  it("generation lifecycle over HTTP: estimate, create (201), get, list, patch, like, explore, delete", async () => {
    const gens = await import("@/app/api/v1/generations/route");
    const one = await import("@/app/api/v1/generations/[id]/route");
    const estimate = await call((await import("@/app/api/v1/generations/estimate/route")).POST, authed("/api/v1/generations/estimate", { method: "POST", body: JSON.stringify({ kind: "text-to-image", modelId: "nano-banana-pro", params: {} }) }));
    expect(await estimate.json()).toEqual({ credits: 0, billing: "mock", provider: "mock" });

    const created = await call(gens.POST, authed("/api/v1/generations", { method: "POST", headers: { "idempotency-key": "http-1" }, body: JSON.stringify({ kind: "text-to-image", modelId: "nano-banana-pro", params: { prompt: "a red kite over dunes" } }) }));
    expect(created.status).toBe(201);
    const dto = (await created.json()) as GenerationDTO;
    expect(dto).toMatchObject({ status: "queued", kind: "text-to-image", modelName: "Nano Banana Pro", billing: "mock", costCredits: 0 });
    const again = (await (await call(gens.POST, authed("/api/v1/generations", { method: "POST", headers: { "idempotency-key": "http-1" }, body: JSON.stringify({ kind: "text-to-image", modelId: "nano-banana-pro", params: { prompt: "a red kite over dunes" } }) }))).json()) as GenerationDTO;
    expect(again.id).toBe(dto.id);

    let current = dto;
    const deadline = Date.now() + 30_000;
    while (current.status !== "succeeded" && current.status !== "failed" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      current = (await (await call(one.GET, authed(`/api/v1/generations/${dto.id}`), { id: dto.id })).json()) as GenerationDTO;
    }
    expect(current.status).toBe("succeeded");
    expect(current.outputs[0]?.kind).toBe("image");
    expect(current.outputs[0]?.thumbnailUrl).toContain("/api/files/");

    const invalid = await call(gens.POST, authed("/api/v1/generations", { method: "POST", body: JSON.stringify({ kind: "text-to-image", modelId: "nano-banana-pro", params: { numOutputs: 99 } }) }));
    expect(invalid.status).toBe(400);
    const notJson = await call(gens.POST, authed("/api/v1/generations", { method: "POST", body: "{" }));
    expect(notJson.status).toBe(400);

    const list = (await (await call(gens.GET, authed("/api/v1/generations?modality=image&limit=10"))).json()) as Paginated<GenerationDTO>;
    expect(list.items.map((g) => g.id)).toContain(dto.id);

    const anon = await call(one.GET, new Request(`http://localhost:3999/api/v1/generations/${dto.id}`), { id: dto.id });
    expect(anon.status).toBe(404); // private
    const patched = (await (await call(one.PATCH, authed(`/api/v1/generations/${dto.id}`, { method: "PATCH", body: JSON.stringify({ isPublic: true }) }), { id: dto.id })).json()) as GenerationDTO;
    expect(patched.isPublic).toBe(true);
    expect((await call(one.GET, new Request(`http://localhost:3999/api/v1/generations/${dto.id}`), { id: dto.id })).status).toBe(200);

    const like = await import("@/app/api/v1/generations/[id]/like/route");
    expect(await (await call(like.POST, authed(`/api/v1/generations/${dto.id}/like`, { method: "POST" }), { id: dto.id })).json()).toEqual({ liked: true, likesCount: 1 });
    expect(await (await call(like.DELETE, authed(`/api/v1/generations/${dto.id}/like`, { method: "DELETE" }), { id: dto.id })).json()).toEqual({ liked: false, likesCount: 0 });

    const explore = (await (await call((await import("@/app/api/v1/explore/route")).GET, new Request("http://localhost:3999/api/v1/explore?modality=image"))).json()) as Paginated<GenerationDTO>;
    expect(explore.items.map((g) => g.id)).toContain(dto.id);

    const cancel = await import("@/app/api/v1/generations/[id]/cancel/route");
    expect((await call(cancel.POST, authed(`/api/v1/generations/${dto.id}/cancel`, { method: "POST" }), { id: dto.id })).status).toBe(409);

    const del = await call(one.DELETE, authed(`/api/v1/generations/${dto.id}`, { method: "DELETE" }), { id: dto.id });
    expect(await del.json()).toEqual({ ok: true });
    expect((await call(one.GET, authed(`/api/v1/generations/${dto.id}`), { id: dto.id })).status).toBe(404);
  });

  it("uploads: detects the kind, enforces the size limit, lists and deletes assets", async () => {
    const { POST } = await import("@/app/api/v1/uploads/route");
    const form = new FormData();
    form.set("file", new File([new Uint8Array(png)], "pink.png", { type: "application/octet-stream" }));
    const res = await call(POST, authed("/api/v1/uploads", { method: "POST", body: form }));
    expect(res.status).toBe(201);
    const asset = (await res.json()) as AssetDTO;
    expect(asset).toMatchObject({ kind: "image", mime: "image/png", width: 40, height: 30, source: "upload", title: "pink" });
    expect(asset.thumbnailUrl).toBeTruthy();

    const junk = new FormData();
    junk.set("file", new File([new TextEncoder().encode("definitely not media")], "notes.txt", { type: "text/plain" }));
    expect((await call(POST, authed("/api/v1/uploads", { method: "POST", body: junk }))).status).toBe(415);

    const big = new FormData();
    big.set("file", new File([new Uint8Array(1024 * 1024 + 10)], "big.png", { type: "image/png" }));
    expect((await call(POST, authed("/api/v1/uploads", { method: "POST", body: big }))).status).toBe(413);

    const assets = await import("@/app/api/v1/assets/route");
    const lib = (await (await call(assets.GET, authed("/api/v1/assets?source=upload"))).json()) as Paginated<AssetDTO>;
    expect(lib.items.map((a) => a.id)).toContain(asset.id);
    const one = await import("@/app/api/v1/assets/[id]/route");
    expect((await call(one.GET, authed(`/api/v1/assets/${asset.id}`), { id: asset.id })).status).toBe(200);
    expect(await (await call(one.DELETE, authed(`/api/v1/assets/${asset.id}`, { method: "DELETE" }), { id: asset.id })).json()).toEqual({ ok: true });
    expect((await call(one.GET, authed(`/api/v1/assets/${asset.id}`), { id: asset.id })).status).toBe(404);
  });

  it("credit transactions are paginated", async () => {
    const { GET } = await import("@/app/api/v1/credits/transactions/route");
    const page = (await (await call(GET, authed("/api/v1/credits/transactions?limit=5"))).json()) as Paginated<{ reason: string; delta: number }>;
    expect(page.items[0]).toMatchObject({ reason: "signup_bonus", delta: 500 });
    expect(page.nextCursor).toBeNull();
  });
});

describe("GET /api/v1/voices", () => {
  it("lists pickable voices (the standard set offline) and requires auth", async () => {
    const { GET } = await import("@/app/api/v1/voices/route");
    const res = await call(GET, authed("/api/v1/voices"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as VoicesDTO;
    expect(body.source).toBe("default");
    expect(body.voices.length).toBeGreaterThan(10);
    const rachel = body.voices.find((v) => v.name === "Rachel");
    expect(rachel).toMatchObject({ id: "21m00Tcm4TlvDq8ikWAM", gender: "female", age: "young", accent: "american" });
    expect(new Set(body.voices.map((v) => v.id)).size).toBe(body.voices.length);

    const anon = await call(GET, new Request("http://localhost:3999/api/v1/voices"));
    expect(anon.status).toBe(401);
  });
});
