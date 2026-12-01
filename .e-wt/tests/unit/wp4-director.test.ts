/**
 * WP4 end-to-end: the Director on the offline mock provider (MOCK_MODE=always, no
 * ANTHROPIC_API_KEY -> deterministic planner + always-accept QA) with a real in-process
 * worker: bible -> cast sheets -> script -> shots -> edit -> render -> HLS publish, series
 * continuation with steering, pause / resume / stop, and the REST routes.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerHandle } from "@/server/jobs/worker";
import type { ModelDef } from "@/lib/models/types";

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "wp4-dir-"));
process.env.DATA_DIR = DATA_DIR;
process.env.WORKER_MODE = "off";
process.env.MOCK_MODE = "always";
process.env.SIGNUP_CREDITS = "1000";
delete process.env.ANTHROPIC_API_KEY;

const USER = "usr_wp4dir";

type Director = typeof import("@/server/director");
let director: Director;
let store: typeof import("@/server/director/store");
let db: typeof import("@/server/db").db;
let schema: typeof import("@/server/db/schema");
let worker: WorkerHandle;
let oneShotId = "";

/** Audio / lipsync models for kinds the catalog may not define yet (served by the mock provider). */
async function ensureTestModels(): Promise<void> {
  const { BASE_MODELS } = await import("@/lib/models/catalog");
  const { PROVIDER_CATALOGS } = await import("@/lib/models/routes");
  const all: ModelDef[] = [...BASE_MODELS, ...PROVIDER_CATALOGS.flatMap((c) => c.models ?? [])];
  const has = (kind: string) => all.some((m) => m.kinds.includes(kind as never));
  const extra: ModelDef[] = [];
  const base = { vendor: "Test", description: "test model", tags: [] as string[], capabilities: {}, routes: [], quality: 3, speed: 3 };
  if (!has("text-to-speech")) extra.push({ ...base, id: "wp4-test-tts", name: "Test TTS", family: "test", modality: "audio", kinds: ["text-to-speech"], pricing: { unit: "1k_chars", credits: 1 } });
  if (!has("music")) extra.push({ ...base, id: "wp4-test-music", name: "Test Music", family: "test", modality: "audio", kinds: ["music"], pricing: { unit: "request", credits: 1 } });
  if (!has("sound-effect")) extra.push({ ...base, id: "wp4-test-sfx", name: "Test SFX", family: "test", modality: "audio", kinds: ["sound-effect"], pricing: { unit: "request", credits: 1 } });
  if (!has("lipsync")) extra.push({ ...base, id: "wp4-test-lipsync", name: "Test Lipsync", family: "test", modality: "video", kinds: ["lipsync"], pricing: { unit: "request", credits: 1 } });
  if (extra.length) PROVIDER_CATALOGS.push({ models: extra });
}

async function waitForProduction(id: string, statuses: string[], timeoutMs: number): Promise<import("@/server/db/schema").ProductionRow> {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    const p = await store.loadProduction(id);
    if (p) last = `${p.status}: ${p.statusMessage ?? ""}`;
    if (p && statuses.includes(p.status)) return p;
    if (p && p.status === "failed" && !statuses.includes("failed")) throw new Error(`production failed: ${p.lastError ?? p.statusMessage}`);
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`production ${id} did not reach ${statuses.join("/")} (last: ${last})`);
}

async function waitUntil(fn: () => Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timed out waiting for ${label}`);
}

const baseSettings = {
  concurrency: 4,
  render: { resolution: "720p" as const, fps: 24 as const, burnSubtitles: false, titleCards: true },
};

beforeAll(async () => {
  await ensureTestModels();
  const { boot } = await import("@/server/boot");
  await boot({ startWorker: false });
  db = (await import("@/server/db")).db;
  schema = await import("@/server/db/schema");
  const credits = await import("@/server/credits");
  director = await import("@/server/director");
  store = await import("@/server/director/store");
  await db.insert(schema.user).values({ id: USER, name: "WP4 Director", email: "wp4dir@example.com", emailVerified: true });
  await credits.ensureWallet(USER);
  const { startWorker } = await import("@/server/jobs/worker");
  worker = startWorker({ concurrency: 8, heavyConcurrency: 2, idleIntervalMs: 200 });
});

afterAll(async () => {
  await worker?.stop(10_000);
});

describe("director: one-shot production", () => {
  it("runs to completed and publishes an HLS episode", async () => {
    const { createProductionSchema } = await import("@/lib/director/schema");
    const prod = await director.createProduction(
      USER,
      createProductionSchema.parse({
        prompt: "A clockmaker's apprentice discovers the town's tower clock is keeping time for something else",
        mode: "one_shot",
        targetEpisodeSeconds: 20,
        // Pin a model without native dialogue so the TTS + lipsync path runs.
        settings: { ...baseSettings, models: { video: "kling-4", videoDialogue: "kling-4" } },
      }),
    );
    expect(prod.status).toBe("planning");
    oneShotId = prod.id;
    const done = await waitForProduction(prod.id, ["completed"], 170_000);

    expect(done.bible).toBeTruthy();
    expect(done.bible!.characters.length).toBeGreaterThanOrEqual(2);
    for (const ch of done.bible!.characters) {
      expect(done.castMap[ch.key]?.sheetAssetId, `sheet for ${ch.key}`).toBeTruthy();
      expect(done.castMap[ch.key]?.voiceId, `voice for ${ch.key}`).toBeTruthy();
    }
    for (const loc of done.bible!.locations) expect(done.locationMap[loc.key], `plate for ${loc.key}`).toBeTruthy();

    const eps = await store.listEpisodes(prod.id);
    expect(eps).toHaveLength(1);
    const ep = eps[0]!;
    expect(ep.status).toBe("published");
    expect(ep.script?.shots.length).toBeGreaterThanOrEqual(2);
    expect(ep.timelineId).toBeTruthy();
    expect(ep.renderAssetId).toBeTruthy();
    expect(ep.durationMs).toBeGreaterThan(10_000);
    expect(ep.hlsSegmentCount).toBeGreaterThan(0);

    const shots = await store.listShots(ep.id);
    expect(shots.length).toBe(ep.script!.shots.length);
    for (const s of shots) {
      expect(s.status, `shot ${s.spec.key}`).toBe("ready");
      expect(s.finalAssetId).toBeTruthy();
      expect(s.keyframeAssetId).toBeTruthy();
      expect(s.lastFrameAssetId).toBeTruthy();
      expect(s.qa.length).toBeGreaterThanOrEqual(1);
      expect(s.modelId).toBe("kling-4");
      if (s.spec.dialogue.length) expect(s.dialogueAssetIds.length).toBe(s.spec.dialogue.length);
    }
    // Close single-speaker dialogue shots get a lipsync pass.
    const close = shots.find((s) => s.spec.dialogue.length && ["close", "medium_close", "extreme_close"].includes(s.spec.shotSize));
    if (close) expect(close.finalAssetId).not.toBe(close.clipAssetId);
    // Continuity chaining: a continuous shot starts from the previous shot's last frame.
    const chained = shots.find((s) => s.spec.continuity.fromPreviousShot);
    if (chained) expect(chained.keyframeAssetId).toBe(shots.find((s) => s.index === chained.index - 1)!.lastFrameAssetId);

    // Timeline: picture + dialogue + subtitles + title card.
    const { getTimelineById } = await import("@/server/editor");
    const tl = await getTimelineById(ep.timelineId!);
    const track = (id: string) => tl!.data.tracks.find((t) => t.id === id)!;
    expect(track("video").clips.length).toBe(shots.length);
    expect(track("dialogue").clips.length).toBeGreaterThan(0);
    expect(track("subtitles").clips.length).toBeGreaterThan(0);
    expect(track("titles").clips.length).toBe(1);
    expect(track("music").duckUnderDialogue).toBe(true);

    // The live channel playlist exists and was ended.
    const { storage } = await import("@/server/storage");
    const playlist = (await storage().getBuffer(`streams/${prod.id}/index.m3u8`)).toString("utf8");
    expect(playlist).toContain("#EXTM3U");
    expect(playlist).toContain("#EXT-X-ENDLIST");
    expect(done.streamStatus).toBe("ended");

    const state = await director.getProductionState(prod.id, USER);
    expect(state?.isOwner).toBe(true);
    expect(state?.stream.playlistUrl).toBe(`/api/stream/${prod.id}/index.m3u8`);
    expect(state?.episodes[0]?.render?.url).toBeTruthy();
    expect(state?.cast.every((c) => c.sheet)).toBe(true);
    expect(state?.messages.some((m) => m.content.startsWith("Production started"))).toBe(true);
    expect(state?.messages.some((m) => m.kind === "milestone" && /live on the channel/.test(m.content))).toBe(true);
    // Not visible to others while private.
    expect(await director.getProductionState(prod.id, "usr_someone_else")).toBeNull();
  }, 180_000);
});

describe("director: director's cut", () => {
  it("regenerates a shot of a published episode and re-cuts the existing timeline", async () => {
    expect(oneShotId).toBeTruthy();
    const ep = (await store.listEpisodes(oneShotId))[0]!;
    const shots = await store.listShots(ep.id);
    const target = shots[shots.length - 1]!;
    const { getTimelineById } = await import("@/server/editor");
    const before = await getTimelineById(ep.timelineId!);
    await director.regenerateShot(target.id, USER, { videoPrompt: "The same moment, but the camera slowly cranes up" });
    expect((await store.loadShot(target.id))?.status).toBe("pending");
    await waitForProduction(oneShotId, ["completed"], 120_000);
    const shot = await store.loadShot(target.id);
    expect(shot?.status).toBe("ready");
    expect(shot?.finalAssetId).not.toBe(target.finalAssetId);
    expect(shot?.spec.videoPrompt).toContain("cranes up");
    const after = await getTimelineById(ep.timelineId!);
    expect(after!.version).toBeGreaterThan(before!.version);
    const clip = after!.data.tracks.find((t) => t.id === "video")!.clips.find((c) => c.shotId === target.id);
    expect(clip && clip.type === "video" ? clip.assetId : null).toBe(shot?.finalAssetId);
    const epAfter = (await store.listEpisodes(oneShotId))[0]!;
    expect(epAfter.status).toBe("published");
    expect(epAfter.renderAssetId).not.toBe(ep.renderAssetId);
  }, 150_000);
});

describe("director: approval checkpoints", () => {
  it("waits for bible approval, applies edits, then continues", async () => {
    const { createProductionSchema } = await import("@/lib/director/schema");
    const prod = await director.createProduction(
      USER,
      createProductionSchema.parse({
        prompt: "A tiny robot gardener on a space station",
        targetEpisodeSeconds: 10,
        settings: { ...baseSettings, checkpoints: { approveBible: true, approveStoryboard: false, approveCut: false } },
      }),
    );
    const waiting = await waitForProduction(prod.id, ["awaiting_approval"], 60_000);
    expect(waiting.pendingApproval).toBe("bible");
    await expect(director.approveCheckpoint(prod.id, USER, "cut")).rejects.toMatchObject({ status: 409 });
    await director.approveCheckpoint(prod.id, USER, "bible", { title: "Sprout" });
    const after = await store.loadProduction(prod.id);
    expect(after?.pendingApproval).toBeNull();
    expect(after?.bible?.title).toBe("Sprout");
    await waitUntil(async () => !!(await store.loadProduction(prod.id))?.castMap && Object.keys((await store.loadProduction(prod.id))!.castMap).length > 0, 60_000, "casting after approval");
    await director.stopProduction(prod.id, USER);
    expect((await store.loadProduction(prod.id))?.status).toBe("stopped");
  }, 120_000);
});

describe("director: series with steering", () => {
  it("creates episode 2 and feeds the steering note into its script", async () => {
    const { createProductionSchema } = await import("@/lib/director/schema");
    const prod = await director.createProduction(
      USER,
      createProductionSchema.parse({
        prompt: "Two rival food-truck owners keep ending up parked side by side",
        mode: "series",
        maxEpisodes: 2,
        targetEpisodeSeconds: 10,
        settings: { ...baseSettings, audio: { dialogue: true, music: false, sfx: false, subtitles: true } },
      }),
    );
    // Steer once episode 1 has its script (so the note lands in episode 2).
    await waitUntil(async () => !!(await store.listEpisodes(prod.id))[0]?.script, 60_000, "episode 1 script");
    const note = "Make it rain heavily in the next episode";
    const steer = await director.postSteer(prod.id, USER, note, "next_episode");
    const done = await waitForProduction(prod.id, ["completed"], 175_000);
    const eps = await store.listEpisodes(prod.id);
    expect(eps.map((e) => e.index)).toEqual([0, 1]);
    expect(eps.every((e) => e.status === "published")).toBe(true);
    expect(eps[1]!.script!.synopsis).toContain(note);
    const msgs = await store.listMessages(prod.id);
    expect(msgs.find((m) => m.id === steer.id)?.consumedAt).toBeTruthy();
    expect(done.memory.episodes.map((e) => e.index)).toEqual([0, 1]);
    const { storage } = await import("@/server/storage");
    const playlist = (await storage().getBuffer(`streams/${prod.id}/index.m3u8`)).toString("utf8");
    expect(playlist).toContain("#EXT-X-DISCONTINUITY");
  }, 180_000);
});

describe("director: controls", () => {
  it("pauses (no new shot jobs), resumes and stops", async () => {
    const { createProductionSchema } = await import("@/lib/director/schema");
    const { eq, and, inArray } = await import("drizzle-orm");
    const prod = await director.createProduction(
      USER,
      createProductionSchema.parse({ prompt: "A lighthouse that only shines for ships from the future", mode: "infinite", targetEpisodeSeconds: 20, settings: { ...baseSettings, concurrency: 1 } }),
    );
    await waitUntil(async () => (await store.loadProduction(prod.id))?.status === "producing", 90_000, "producing");
    await director.pauseProduction(prod.id, USER);
    expect((await store.loadProduction(prod.id))?.status).toBe("paused");
    const shotJobs = async () =>
      (await db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.type, "director.shot"))).length;
    // Let in-flight work settle, then make sure nothing new is scheduled while paused.
    await new Promise((r) => setTimeout(r, 1500));
    const before = await shotJobs();
    await new Promise((r) => setTimeout(r, 4000));
    expect(await shotJobs()).toBe(before);
    expect((await store.loadProduction(prod.id))?.status).toBe("paused");

    await director.resumeProduction(prod.id, USER);
    await waitUntil(async () => (await store.loadProduction(prod.id))?.status !== "paused", 10_000, "resume");

    await director.stopProduction(prod.id, USER);
    const stopped = await store.loadProduction(prod.id);
    expect(stopped?.status).toBe("stopped");
    expect(stopped?.streamStatus).toBe("ended");
    const eps = await store.listEpisodes(prod.id);
    const shotIds = (await Promise.all(eps.map((e) => store.listShots(e.id)))).flat().map((s) => s.id);
    const open = await db
      .select({ id: schema.jobs.id })
      .from(schema.jobs)
      .where(and(inArray(schema.jobs.refId, [prod.id, ...eps.map((e) => e.id), ...shotIds]), inArray(schema.jobs.status, ["queued", "waiting"])));
    expect(open).toHaveLength(0);
    await expect(director.pauseProduction(prod.id, USER)).rejects.toMatchObject({ status: 409 });
  }, 120_000);
});

describe("director: REST routes", () => {
  it("lists, reads, patches, steers and serves the public watch page", async () => {
    const { createApiKey } = await import("@/server/apikeys");
    const key = (await createApiKey(USER, "wp4 tests")).key;
    const authed = (url: string, init: RequestInit = {}) => new Request(`http://localhost${url}`, { ...init, headers: { authorization: `Bearer ${key}`, ...(init.headers as Record<string, string> | undefined) } });
    const list = await import("@/app/api/v1/productions/route");
    const one = await import("@/app/api/v1/productions/[id]/route");
    const messages = await import("@/app/api/v1/productions/[id]/messages/route");
    const watch = await import("@/app/api/v1/watch/[id]/route");
    const regen = await import("@/app/api/v1/shots/[id]/regenerate/route");

    const res = await list.GET(authed("/api/v1/productions?limit=2"), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const page = (await res.json()) as { items: Array<{ id: string; status: string }>; nextCursor: string | null };
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeTruthy();
    const id = page.items[1]!.id;

    const got = await one.GET(authed(`/api/v1/productions/${id}`), { params: Promise.resolve({ id }) });
    expect(got.status).toBe(200);
    expect(((await got.json()) as { isOwner: boolean }).isOwner).toBe(true);

    const patch = await one.PATCH(authed(`/api/v1/productions/${id}`, { method: "PATCH", body: JSON.stringify({ isPublic: true, title: "Renamed" }) }), { params: Promise.resolve({ id }) });
    expect(patch.status).toBe(200);
    const state = (await patch.json()) as { production: { title: string; isPublic: boolean; publicSlug: string } };
    expect(state.production).toMatchObject({ title: "Renamed", isPublic: true });

    const steer = await messages.POST(authed(`/api/v1/productions/${id}/messages`, { method: "POST", body: JSON.stringify({ message: "More close-ups please" }) }), { params: Promise.resolve({ id }) });
    expect(steer.status).toBe(201);
    expect(((await steer.json()) as { kind: string }).kind).toBe("steer");

    const anon = new Request(`http://localhost/api/v1/watch/${state.production.publicSlug}`);
    const pub = await watch.GET(anon, { params: Promise.resolve({ id: state.production.publicSlug }) });
    expect(pub.status).toBe(200);
    const pubState = (await pub.json()) as { isOwner: boolean; shots: unknown[]; messages: Array<{ kind: string }> };
    expect(pubState.isOwner).toBe(false);
    expect(pubState.messages.every((m) => m.kind === "milestone")).toBe(true);

    const unauth = await list.POST(new Request("http://localhost/api/v1/productions", { method: "POST", body: JSON.stringify({ prompt: "a film" }) }), { params: Promise.resolve({}) });
    expect(unauth.status).toBe(401);
    const invalid = await list.POST(authed("/api/v1/productions", { method: "POST", body: JSON.stringify({ prompt: "x" }) }), { params: Promise.resolve({}) });
    expect(invalid.status).toBe(400);
    const missing = await regen.POST(authed("/api/v1/shots/sht_nope/regenerate", { method: "POST" }), { params: Promise.resolve({ id: "sht_nope" }) });
    expect(missing.status).toBe(404);
  }, 60_000);
});
