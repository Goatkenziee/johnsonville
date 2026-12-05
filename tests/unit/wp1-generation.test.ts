/**
 * WP1: createGeneration -> generation.run (real in-process worker) -> assets, with
 * credits: mock is free, platform routes debit and refund on failure, failover, retries,
 * idempotency, cancel, pagination.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GenerationRow } from "@/server/db/schema";
import type { ProviderAdapter, ProviderOutput } from "@/server/providers/types";
import type { WorkerHandle } from "@/server/jobs/worker";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "wp1-gen-"));
process.env.DATA_DIR = dataDir;
process.env.WORKER_MODE = "off";
// Real routes must be selectable here (vitest defaults to MOCK_MODE=always).
process.env.MOCK_MODE = "auto";
process.env.SIGNUP_CREDITS = "500";

type Gen = typeof import("@/server/generation");
let gen: Gen;
let db: typeof import("@/server/db").db;
let schema: typeof import("@/server/db/schema");
let credits: typeof import("@/server/credits");
let worker: WorkerHandle;
let png: Buffer;
/** Platform price of one nano-banana-pro image, read from the catalog (includes the margin). */
let IMG = 0;
let IMG2 = 0;

const USER = "usr_wp1gen";
const OTHER = "usr_wp1other";

/** Fake platform providers wired into the catalog (prompt markers select behaviour). */
const calls = { aSubmit: 0, aCancel: 0, bSubmit: 0, flaky: 0 };
let fakeBEnabled = false;

async function waitFor(id: string, statuses: string[] = ["succeeded", "failed", "canceled"], timeoutMs = 60_000): Promise<GenerationRow> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = await gen.getGeneration(id);
    if (row && statuses.includes(row.status)) return row;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`generation ${id} did not reach ${statuses.join("/")} in time`);
}

beforeAll(async () => {
  const { boot } = await import("@/server/boot");
  await boot({ startWorker: false });
  gen = await import("@/server/generation");
  db = (await import("@/server/db")).db;
  schema = await import("@/server/db/schema");
  credits = await import("@/server/credits");
  const models = await import("@/lib/models");
  const nb = models.getModel("nano-banana-pro")!;
  IMG = models.estimateCredits(nb, "text-to-image", { prompt: "a blue square" });
  IMG2 = models.estimateCredits(nb, "text-to-image", { prompt: "a blue square", numOutputs: 2 });
  const sharp = (await import("sharp")).default;
  png = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#3366cc" } }).png().toBuffer();

  for (const [id, email] of [
    [USER, "wp1gen@example.com"],
    [OTHER, "wp1other@example.com"],
  ]) {
    await db.insert(schema.user).values({ id: id!, name: "WP1 Tester", email: email!, emailVerified: true });
    await credits.ensureWallet(id!);
  }

  const { registerProvider } = await import("@/server/providers/registry");
  const { ProviderError } = await import("@/server/providers/types");
  const info = (id: "replicate" | "luma"): ProviderAdapter["info"] => ({ id, label: `Fake ${id}`, description: "test", website: "", credentialFields: [], envVars: [] });
  const image = (): ProviderOutput[] => [{ kind: "image", data: png, mime: "image/png", width: 64, height: 48 }];
  registerProvider({
    info: info("replicate"),
    envCredentials: () => ({ token: "test" }),
    async submit(req) {
      calls.aSubmit++;
      if (req.prompt.includes("[fail]") || req.prompt.includes("[failover]")) throw new ProviderError("content policy violation", false, 422);
      if (req.prompt.includes("[flaky]") && calls.flaky++ === 0) throw new ProviderError("upstream 503", true, 503);
      return { type: "pending", externalId: `a_${calls.aSubmit}`, pollAfterMs: 200 };
    },
    async poll(req) {
      if (req.prompt.includes("[hang]")) return { type: "pending", progress: 0.3, pollAfterMs: 200 };
      if (req.prompt.includes("[badoutput]")) return { type: "completed", outputs: [...image(), { kind: "image" }] };
      if (req.prompt.includes("[json]")) {
        return { type: "completed", outputs: [...image(), { kind: "json", json: { text: "Every story starts somewhere.", words: [{ text: "Every", startMs: 0, endMs: 300 }] } }] };
      }
      if (req.prompt.includes("[pollfail]")) return { type: "failed", error: "provider job crashed", retryable: false };
      return { type: "completed", outputs: image() };
    },
    async cancel() {
      calls.aCancel++;
    },
  });
  registerProvider({
    info: info("luma"),
    envCredentials: () => (fakeBEnabled ? { token: "b" } : null),
    async submit() {
      calls.bSubmit++;
      return { type: "completed", outputs: image() };
    },
    async poll() {
      return { type: "failed", error: "unexpected poll" };
    },
  });
  const { getModel } = await import("@/lib/models");
  const model = getModel("nano-banana-pro");
  if (!model) throw new Error("catalog is missing nano-banana-pro");
  model.routes.unshift({ provider: "replicate", endpoint: "fake/a" }, { provider: "luma", endpoint: "fake/b" });

  const { startWorker } = await import("@/server/jobs/worker");
  worker = startWorker({ concurrency: 3, heavyConcurrency: 1, idleIntervalMs: 100 });
});

afterAll(async () => {
  await worker?.stop(5_000);
  const { closeDb } = await import("@/server/db");
  await closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe("mock route (offline)", () => {
  it("text-to-video goes queued -> running -> succeeded with a probed output, free of charge", async () => {
    const before = await credits.getBalance(USER);
    const events: Array<Record<string, unknown>> = [];
    const { subscribe } = await import("@/server/events/bus");
    const unsubscribe = subscribe(USER, (e) => {
      if (e.type === "generation.updated") events.push(e.data ?? {});
    });
    const row = await gen.createGeneration(USER, {
      kind: "text-to-video",
      modelId: "kling-4",
      params: { prompt: "A lighthouse keeper climbs the stairs at night", durationSec: 6, resolution: "720p", aspectRatio: "16:9" },
      inputs: [],
    });
    expect(row.status).toBe("queued");
    expect(row.provider).toBe("mock");
    expect(row.billing).toBe("mock");
    expect(row.costCredits).toBe(0);

    const done = await waitFor(row.id);
    unsubscribe();
    expect(done.status).toBe("succeeded");
    expect(done.outputAssetIds).toHaveLength(1);
    expect(done.progress).toBe(1);
    expect(await credits.getBalance(USER)).toBe(before);

    const dto = await gen.getGenerationDTO(row.id, USER);
    expect(dto?.outputs[0]?.kind).toBe("video");
    expect(dto?.outputs[0]?.durationMs).toBeGreaterThan(2900);
    expect(dto?.outputs[0]?.url).toContain("/api/files/");
    // Durations snap to the nearest supported value (kling-4 allows 3/5/8/... s, so 6 -> 5).
    expect(dto?.params.durationSec).toBe(5);

    const statuses = events.map((e) => e.status);
    expect(statuses).toContain("queued");
    expect(statuses).toContain("running");
    expect(statuses).toContain("succeeded");
    expect(events.some((e) => typeof e.progress === "number" && e.progress > 0 && e.progress < 1)).toBe(true);

    // The asset row points back to the generation and the file exists in storage.
    const { getAsset } = await import("@/server/assets");
    const asset = await getAsset(done.outputAssetIds[0]!);
    expect(asset?.source).toBe("generation");
    expect(asset?.generationId).toBe(row.id);
    const { storage } = await import("@/server/storage");
    expect((await storage().stat(asset!.storageKey))?.size).toBeGreaterThan(1000);
  });

  it("json outputs (word timings / transcripts) land in the media asset metadata", async () => {
    const row = await gen.createGeneration(USER, { kind: "text-to-image", modelId: "nano-banana-pro", params: { prompt: "[json] x" }, inputs: [] });
    const done = await waitFor(row.id);
    expect(done.status).toBe("succeeded");
    expect(done.outputAssetIds).toHaveLength(1);
    const { getAsset } = await import("@/server/assets");
    const meta = (await getAsset(done.outputAssetIds[0]!))?.metadata as Record<string, unknown>;
    expect(meta.transcript).toBe("Every story starts somewhere.");
    expect(meta.words).toEqual([{ text: "Every", startMs: 0, endMs: 300 }]);
    expect(meta.provider).toBe("replicate");
  });

  it("validates inputs: ownership, roles and requirements", async () => {
    const { createAssetFromBuffer } = await import("@/server/assets");
    const foreign = await createAssetFromBuffer(png, { userId: OTHER, kind: "image", mime: "image/png", source: "upload" });
    await expect(
      gen.createGeneration(USER, { kind: "image-to-video", modelId: "kling-4", params: { prompt: "x" }, inputs: [{ role: "start_frame", assetId: foreign.id }] }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(gen.createGeneration(USER, { kind: "image-to-video", modelId: "kling-4", params: { prompt: "x" }, inputs: [] })).rejects.toMatchObject({ status: 400 });
    await expect(gen.createGeneration(USER, { kind: "text-to-video", modelId: "kling-4", params: {}, inputs: [] })).rejects.toThrow(/needs a prompt/);
    await expect(gen.createGeneration(USER, { kind: "music", modelId: "kling-4", params: { prompt: "x" }, inputs: [] })).rejects.toThrow(/does not support/);
    await expect(gen.createGeneration(USER, { kind: "text-to-image", modelId: "nope", params: { prompt: "x" }, inputs: [] })).rejects.toMatchObject({ status: 404 });
  });
});

describe("platform route billing", () => {
  it("debits on a platform route and keeps the charge on success", async () => {
    const before = await credits.getBalance(USER);
    const row = await gen.createGeneration(USER, { kind: "text-to-image", modelId: "nano-banana-pro", params: { prompt: "a blue square" }, inputs: [] });
    expect(row.provider).toBe("replicate");
    expect(row.billing).toBe("platform");
    expect(row.costCredits).toBe(IMG);
    expect(await credits.getBalance(USER)).toBe(before - IMG);
    const done = await waitFor(row.id);
    expect(done.status).toBe("succeeded");
    const dto = await gen.getGenerationDTO(row.id, USER);
    expect(dto?.outputs[0]).toMatchObject({ kind: "image", mime: "image/png", width: 64, height: 48 });
    expect(dto?.outputs[0]?.thumbnailUrl).toBeTruthy(); // images are processed inline
    expect(await credits.getBalance(USER)).toBe(before - IMG);
  });

  it("refunds when the provider fails permanently and no failover route exists", async () => {
    fakeBEnabled = false;
    const before = await credits.getBalance(USER);
    const row = await gen.createGeneration(USER, { kind: "text-to-image", modelId: "nano-banana-pro", params: { prompt: "[fail] forbidden" }, inputs: [] });
    expect(await credits.getBalance(USER)).toBe(before - IMG);
    const done = await waitFor(row.id);
    expect(done.status).toBe("failed");
    expect(done.error).toContain("content policy violation");
    expect(await credits.getBalance(USER)).toBe(before);
    const txs = await db.select().from(schema.creditTransactions);
    const forGen = txs.filter((t) => t.refId === row.id);
    expect(forGen.map((t) => t.delta).sort((a, b) => a - b)).toEqual([-IMG, IMG]);
    expect(forGen.find((t) => t.delta > 0)?.reason).toBe("refund");
  });

  it("refunds when the provider job fails while polling", async () => {
    const before = await credits.getBalance(USER);
    const row = await gen.createGeneration(USER, { kind: "text-to-image", modelId: "nano-banana-pro", params: { prompt: "[pollfail] x" }, inputs: [] });
    const done = await waitFor(row.id);
    expect(done.status).toBe("failed");
    expect(done.error).toContain("provider job crashed");
    expect(await credits.getBalance(USER)).toBe(before);
  });

  it("an invalid output fails the generation, refunds and removes partial outputs", async () => {
    fakeBEnabled = false;
    const before = await credits.getBalance(USER);
    const row = await gen.createGeneration(USER, { kind: "text-to-image", modelId: "nano-banana-pro", params: { prompt: "[badoutput] x" }, inputs: [] });
    const done = await waitFor(row.id);
    expect(done.status).toBe("failed");
    expect(done.error).toContain("without content");
    expect(done.outputAssetIds).toEqual([]);
    expect(await credits.getBalance(USER)).toBe(before);
    const { eq } = await import("drizzle-orm");
    const leftovers = await db.select().from(schema.assets).where(eq(schema.assets.generationId, row.id));
    expect(leftovers).toHaveLength(0);
  });

  it("fails over once to the next configured route on a non-retryable failure", async () => {
    fakeBEnabled = true;
    const b = calls.bSubmit;
    const before = await credits.getBalance(USER);
    const row = await gen.createGeneration(USER, { kind: "text-to-image", modelId: "nano-banana-pro", params: { prompt: "[failover] x" }, inputs: [] });
    const done = await waitFor(row.id);
    fakeBEnabled = false;
    expect(done.status).toBe("succeeded");
    expect(done.provider).toBe("luma");
    expect(calls.bSubmit).toBe(b + 1);
    expect(await credits.getBalance(USER)).toBe(before - IMG);
  });

  it("retries retryable submit errors through the job's attempts", async () => {
    const row = await gen.createGeneration(USER, { kind: "text-to-image", modelId: "nano-banana-pro", params: { prompt: "[flaky] x" }, inputs: [] });
    const done = await waitFor(row.id, undefined, 90_000);
    expect(done.status).toBe("succeeded");
    expect(calls.flaky).toBeGreaterThanOrEqual(2);
  });

  it("is idempotent per idempotency key (one row, one debit)", async () => {
    const before = await credits.getBalance(USER);
    const input = { kind: "text-to-image" as const, modelId: "nano-banana-pro", params: { prompt: "idempotent" }, inputs: [], idempotencyKey: "idem-1" };
    const [a, b] = await Promise.all([gen.createGeneration(USER, input), gen.createGeneration(USER, input)]);
    expect(a.id).toBe(b.id);
    await waitFor(a.id);
    expect(await credits.getBalance(USER)).toBe(before - IMG);
  });

  it("rejects with InsufficientCreditsError when the wallet is too small", async () => {
    await db.update(schema.wallets).set({ balance: 5 });
    await expect(gen.createGeneration(OTHER, { kind: "text-to-image", modelId: "nano-banana-pro", params: { prompt: "x" }, inputs: [] })).rejects.toThrow(/Insufficient credits/);
    const rows = await db.select().from(schema.generations);
    expect(rows.filter((r) => r.userId === OTHER)).toHaveLength(0);
    await db.update(schema.wallets).set({ balance: 500 });
  });

  it("cancel stops the job, cancels at the provider and refunds", async () => {
    const before = await credits.getBalance(USER);
    const row = await gen.createGeneration(USER, { kind: "text-to-image", modelId: "nano-banana-pro", params: { prompt: "[hang] x" }, inputs: [] });
    await waitFor(row.id, ["running"]);
    // Wait until the provider job id is recorded (submitted, now polling).
    const deadline = Date.now() + 10_000;
    while (!(await gen.getGeneration(row.id))?.externalId && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    const cancels = calls.aCancel;
    await gen.cancelGeneration(row.id, USER);
    const after = await gen.getGeneration(row.id);
    expect(after?.status).toBe("canceled");
    expect(calls.aCancel).toBe(cancels + 1);
    expect(await credits.getBalance(USER)).toBe(before);
    const { jobs } = schema;
    const { eq } = await import("drizzle-orm");
    const [job] = await db.select().from(jobs).where(eq(jobs.refId, row.id));
    expect(job?.status).toBe("canceled");
    await expect(gen.cancelGeneration(row.id, OTHER)).rejects.toMatchObject({ status: 404 });
  });
});

describe("queries", () => {
  it("estimate reflects billing, statuses snapshot, pagination and public feed", async () => {
    expect(await gen.estimateGenerationCost(USER, { kind: "text-to-image", modelId: "nano-banana-pro", params: { numOutputs: 2 } })).toEqual({ credits: IMG2, billing: "platform", provider: "replicate" });
    expect(await gen.estimateGenerationCost(USER, { kind: "text-to-video", modelId: "kling-4", params: {} })).toMatchObject({ credits: 0, billing: "mock", provider: "mock" });

    const all = await gen.listGenerations(USER, { limit: 100 });
    expect(all.items.length).toBeGreaterThanOrEqual(8);
    const seen = new Set<string>();
    let cursor: Date | null = null;
    for (let i = 0; i < 20; i++) {
      const page: Awaited<ReturnType<Gen["listGenerations"]>> = await gen.listGenerations(USER, { limit: 3, cursor });
      for (const item of page.items) {
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
      }
      if (!page.nextCursor) break;
      cursor = new Date(page.nextCursor);
    }
    expect(seen.size).toBe(all.items.length);
    const videos = await gen.listGenerations(USER, { modality: "video" });
    expect(videos.items.every((g) => g.kind.includes("video"))).toBe(true);

    const statuses = await gen.getGenerationsStatus(all.items.slice(0, 2).map((g) => g.id));
    expect(statuses).toHaveLength(2);

    const succeeded = all.items.find((g) => g.status === "succeeded" && g.kind === "text-to-image")!;
    const { updateGeneration, setLike } = await import("@/server/generation/manage");
    expect((await gen.listPublicGenerations({})).items.find((g) => g.id === succeeded.id)).toBeUndefined();
    await updateGeneration(succeeded.id, USER, { isPublic: true });
    const feed = await gen.listPublicGenerations({ modality: "image" });
    expect(feed.items.map((g) => g.id)).toContain(succeeded.id);
    expect(await gen.getGenerationDTO(succeeded.id, OTHER)).not.toBeNull();
    expect(await setLike(succeeded.id, OTHER, true)).toEqual({ liked: true, likesCount: 1 });
    expect(await setLike(succeeded.id, OTHER, true)).toEqual({ liked: true, likesCount: 1 });
    expect(await setLike(succeeded.id, OTHER, false)).toEqual({ liked: false, likesCount: 0 });
  });
});
