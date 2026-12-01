/**
 * WP8 end-to-end (mock providers, no ANTHROPIC_API_KEY -> offline intent parser) with a real
 * in-process worker: talk to the Director on a published film ("make the music darker",
 * "regenerate shot 2 with a sunrise", a Nano Banana poster, "make it a stick figure
 * explainer" + next episode), a narrated-stills production end to end, episode progress,
 * the chat / styles REST routes and the previews job.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerHandle } from "@/server/jobs/worker";
import type { ModelDef } from "@/lib/models/types";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "wp8-chat-"));
process.env.WORKER_MODE = "off";
process.env.MOCK_MODE = "always";
process.env.SIGNUP_CREDITS = "1000";
delete process.env.ANTHROPIC_API_KEY;

const USER = "usr_wp8chat";

let director: typeof import("@/server/director");
let chat: typeof import("@/server/director/chat");
let store: typeof import("@/server/director/store");
let editor: typeof import("@/server/editor");
let worker: WorkerHandle;
let filmId = "";

async function ensureTestModels(): Promise<void> {
  const { BASE_MODELS } = await import("@/lib/models/catalog");
  const { PROVIDER_CATALOGS } = await import("@/lib/models/routes");
  const all: ModelDef[] = [...BASE_MODELS, ...PROVIDER_CATALOGS.flatMap((c) => c.models ?? [])];
  const has = (kind: string) => all.some((m) => m.kinds.includes(kind as never));
  const base = { vendor: "Test", description: "test model", tags: [] as string[], capabilities: {}, routes: [], quality: 3, speed: 3 };
  const extra: ModelDef[] = [];
  if (!has("text-to-speech")) extra.push({ ...base, id: "wp8-test-tts", name: "Test TTS", family: "test", modality: "audio", kinds: ["text-to-speech"], pricing: { unit: "1k_chars", credits: 1 } });
  if (!has("music")) extra.push({ ...base, id: "wp8-test-music", name: "Test Music", family: "test", modality: "audio", kinds: ["music"], pricing: { unit: "request", credits: 1 } });
  if (!has("sound-effect")) extra.push({ ...base, id: "wp8-test-sfx", name: "Test SFX", family: "test", modality: "audio", kinds: ["sound-effect"], pricing: { unit: "request", credits: 1 } });
  if (!has("lipsync")) extra.push({ ...base, id: "wp8-test-lipsync", name: "Test Lipsync", family: "test", modality: "video", kinds: ["lipsync"], pricing: { unit: "request", credits: 1 } });
  if (extra.length) PROVIDER_CATALOGS.push({ models: extra });
}

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs: number, label: string): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function waitForStatus(id: string, statuses: string[], timeoutMs: number) {
  return waitFor(
    async () => {
      const p = await store.loadProduction(id);
      if (p?.status === "failed" && !statuses.includes("failed")) throw new Error(`production failed: ${p.lastError}`);
      return p && statuses.includes(p.status) ? p : null;
    },
    timeoutMs,
    `production ${id} -> ${statuses.join("/")}`,
  );
}

/** Send a chat message and wait for the Director's reply; returns the turn's messages. */
async function talk(productionId: string, message: string, extra: { assetIds?: string[]; modelId?: string } = {}, timeoutMs = 120_000) {
  const { messageId } = await chat.startDirectorChat(productionId, USER, { message, ...extra });
  const turn = await waitFor(
    async () => {
      const rows = await chat.chatTurnMessages(productionId, messageId);
      return rows.some((m) => m.kind === "chat" && m.role === "director") ? rows : null;
    },
    timeoutMs,
    `reply to "${message}"`,
  );
  const chips = turn.filter((m) => m.kind === "action");
  const reply = turn.find((m) => m.kind === "chat" && m.role === "director")!;
  return { messageId, chips, reply, chip: (tool: string) => chips.find((c) => (c.data as { tool?: string } | null)?.tool === tool) };
}

const chipData = (m: { data: unknown } | undefined) => (m?.data ?? {}) as { tool?: string; status?: string; assetIds?: string[]; episodeIndex?: number };

beforeAll(async () => {
  await ensureTestModels();
  const { boot } = await import("@/server/boot");
  await boot({ startWorker: false });
  const { db } = await import("@/server/db");
  const schema = await import("@/server/db/schema");
  const credits = await import("@/server/credits");
  director = await import("@/server/director");
  chat = await import("@/server/director/chat");
  store = await import("@/server/director/store");
  editor = await import("@/server/editor");
  await db.insert(schema.user).values({ id: USER, name: "WP8 Chat", email: "wp8chat@example.com", emailVerified: true, role: "admin" });
  await credits.ensureWallet(USER);
  const { startWorker } = await import("@/server/jobs/worker");
  worker = startWorker({ concurrency: 8, heavyConcurrency: 2, idleIntervalMs: 200 });

  const { createProductionSchema } = await import("@/lib/director/schema");
  const prod = await director.createProduction(
    USER,
    createProductionSchema.parse({
      prompt: "A lighthouse keeper's daughter finds a map that redraws itself every night",
      mode: "one_shot",
      targetEpisodeSeconds: 16,
      settings: { concurrency: 4, models: { video: "kling-4" }, render: { resolution: "720p", fps: 24, burnSubtitles: false, titleCards: true } },
    }),
  );
  filmId = prod.id;
  await waitForStatus(prod.id, ["completed"], 170_000);
}, 180_000);

afterAll(async () => {
  await worker?.stop(10_000);
});

describe("wp8: talk to the Director (offline parser)", () => {
  it("'make the music darker' composes a new score, re-renders and publishes a director's cut", async () => {
    const ep = (await store.listEpisodes(filmId))[0]!;
    const before = (await editor.getTimelineById(ep.timelineId!))!;
    const oldMusic = before.data.tracks.find((t) => t.id === "music")!.clips.map((c) => ("assetId" in c ? c.assetId : null));
    const t = await talk(filmId, "make the music darker");
    const chip = t.chip("change_music");
    expect(chip, t.reply.content).toBeTruthy();
    expect(chipData(chip).status).toBe("done");
    expect(chipData(chip).episodeIndex).toBe(0);
    const after = (await store.listEpisodes(filmId))[0]!;
    expect(after.status).toBe("published");
    expect(after.renderAssetId).toBeTruthy();
    expect(after.renderAssetId).not.toBe(ep.renderAssetId);
    expect(chipData(chip).assetIds).toContain(after.renderAssetId);
    const tl = (await editor.getTimelineById(ep.timelineId!))!;
    expect(tl.version).toBeGreaterThan(before.version);
    const music = tl.data.tracks.find((tr) => tr.id === "music")!.clips;
    expect(music.length).toBe(1);
    expect(oldMusic).not.toContain(music[0]!.type === "audio" ? music[0]!.assetId : "");
    const prod = (await store.loadProduction(filmId))!;
    expect(prod.bible!.music.mood).toMatch(/darker/);
    expect(t.reply.content).toMatch(/director's cut/i);
    const msgs = await director.getProductionMessages(filmId, USER);
    expect(msgs.some((m) => m.kind === "milestone" && /Director's cut of episode 1 published/.test(m.content))).toBe(true);
    // The chip's render is resolved for the chat UI.
    const dto = msgs.find((m) => m.id === chip!.id)!;
    expect(dto.assets?.[0]?.kind).toBe("video");
  }, 150_000);

  it("generates an image with Nano Banana Pro and sets it as the poster", async () => {
    const t = await talk(filmId, "use nano banana pro to make a poster for this");
    const chip = t.chip("generate_image");
    expect(chipData(chip).status, t.reply.content).toBe("done");
    const ids = chipData(chip).assetIds!;
    expect(ids.length).toBe(1);
    const { getAsset } = await import("@/server/assets");
    const asset = await getAsset(ids[0]!);
    expect(asset?.kind).toBe("image");
    expect((await store.loadProduction(filmId))?.coverAssetId).toBe(ids[0]);
    const { db } = await import("@/server/db");
    const { generations } = await import("@/server/db/schema");
    const { eq } = await import("drizzle-orm");
    const [gen] = await db.select().from(generations).where(eq(generations.id, asset!.generationId!));
    expect(gen?.modelId).toBe("nano-banana-pro");
    expect(gen?.productionId).toBe(filmId);
  }, 90_000);

  it("'regenerate shot 2 with a sunrise' reshoots it and re-cuts the film", async () => {
    const ep = (await store.listEpisodes(filmId))[0]!;
    const shot2 = (await store.listShots(ep.id)).filter((s) => s.status !== "skipped")[1]!;
    const t = await talk(filmId, "regenerate shot 2 with a sunrise");
    const chip = t.chip("regenerate_shot");
    expect(chipData(chip).status, t.reply.content).toBe("done");
    const reset = await store.loadShot(shot2.id);
    expect(reset?.spec.videoPrompt).toMatch(/sunrise/);
    await waitFor(async () => {
      const s = await store.loadShot(shot2.id);
      const e = (await store.listEpisodes(filmId))[0]!;
      const p = await store.loadProduction(filmId);
      return s?.status === "ready" && e.status === "published" && p?.status === "completed" && s.finalAssetId !== shot2.finalAssetId ? true : null;
    }, 150_000, "the reshoot to publish");
    const e = (await store.listEpisodes(filmId))[0]!;
    const tl = (await editor.getTimelineById(e.timelineId!))!;
    const clip = tl.data.tracks.find((tr) => tr.id === "video")!.clips.find((c) => c.shotId === shot2.id);
    expect(clip && "assetId" in clip ? clip.assetId : null).toBe((await store.loadShot(shot2.id))!.finalAssetId);
  }, 170_000);

  it("edits the cut: 'cut scene 1 shorter' trims and republishes", async () => {
    const ep = (await store.listEpisodes(filmId))[0]!;
    const before = (await editor.getTimelineById(ep.timelineId!))!;
    const { timelineDurationMs } = await import("@/lib/timeline/schema");
    const t = await talk(filmId, "cut scene 1 shorter");
    expect(chipData(t.chip("edit_episode")).status, t.reply.content).toBe("done");
    const after = (await editor.getTimelineById(ep.timelineId!))!;
    expect(timelineDurationMs(after.data)).toBeLessThan(timelineDurationMs(before.data));
  }, 120_000);

  it("'make it a stick figure explainer' applies the style to the next episode", async () => {
    const t = await talk(filmId, "make it a stick figure explainer");
    expect(chipData(t.chip("set_series_options")).status, t.reply.content).toBe("done");
    const prod = (await store.loadProduction(filmId))!;
    expect(prod.settings.styleId).toBe("stick-figure-explainer");
    expect(prod.settings.render.burnSubtitles).toBe(true);
    expect(prod.bible!.visualStyle.summary).toMatch(/stick figure/i);
    expect(prod.bible!.characters.some((c) => c.key === "narrator")).toBe(true);

    // Keep building: the next episode is made in the new (stills) style.
    const next = await talk(filmId, "keep going with the next episode");
    expect(chipData(next.chip("control")).status, next.reply.content).toBe("done");
    expect((await store.loadProduction(filmId))?.mode).toBe("series");
    await waitFor(async () => ((await store.listEpisodes(filmId))[1]?.status === "published" ? true : null), 170_000, "episode 2");
    const ep2 = (await store.listEpisodes(filmId))[1]!;
    const shots = await store.listShots(ep2.id);
    expect(shots.every((s) => s.status === "ready" && s.finalAssetId === s.keyframeAssetId && !s.clipAssetId)).toBe(true);
    const tl = (await editor.getTimelineById(ep2.timelineId!))!;
    const pics = tl.data.tracks.find((tr) => tr.id === "video")!.clips;
    expect(pics.every((c) => c.type === "image")).toBe(true);
  }, 180_000);

  it("reports episode progress for the bars", async () => {
    const state = (await director.getProductionState(filmId, USER))!;
    for (const e of state.episodes) {
      expect(e.targetSeconds).toBe(16);
      expect(e.progress).toBe(1);
      expect(e.stage).toBe("Published");
      expect(e.producedSeconds).toBeGreaterThan(5);
      expect(e.shotsTotal).toBeGreaterThan(0);
    }
  });
});

describe("wp8: narrated stills production", () => {
  it("completes end to end with image clips, narration and burned captions", async () => {
    const { createProductionSchema } = await import("@/lib/director/schema");
    const prod = await director.createProduction(
      USER,
      createProductionSchema.parse({
        prompt: "The last train out of a mountain town carries one passenger who shouldn't exist",
        mode: "one_shot",
        targetEpisodeSeconds: 18,
        settings: { styleId: "narrated-stills", concurrency: 4, render: { resolution: "720p", fps: 24, burnSubtitles: false, titleCards: true } },
      }),
    );
    expect(prod.settings.styleId).toBe("narrated-stills");
    expect(prod.settings.render.burnSubtitles).toBe(true);
    // Progress is visible while it builds.
    const mid = await waitFor(async () => {
      const s = await director.getProductionState(prod.id, USER);
      const e = s?.episodes[0];
      return e && e.shotsTotal > 0 ? e : null;
    }, 60_000, "shots to be planned");
    expect(mid.progress).toBeGreaterThanOrEqual(0.1);
    expect(mid.targetSeconds).toBe(18);

    const done = await waitForStatus(prod.id, ["completed"], 170_000);
    expect(done.bible!.characters.some((c) => c.key === "narrator")).toBe(true);
    const ep = (await store.listEpisodes(prod.id))[0]!;
    expect(ep.status).toBe("published");
    const shots = await store.listShots(ep.id);
    expect(shots.length).toBeGreaterThan(1);
    for (const s of shots) {
      expect(s.status).toBe("ready");
      expect(s.finalAssetId).toBe(s.keyframeAssetId);
      expect(s.clipAssetId).toBeNull();
      expect(s.qa).toHaveLength(0);
    }
    expect(shots.some((s) => s.spec.dialogue.some((d) => d.characterKey === "narrator") && s.dialogueAssetIds.length > 0)).toBe(true);
    // No video model was used.
    const { db } = await import("@/server/db");
    const { generations } = await import("@/server/db/schema");
    const { eq } = await import("drizzle-orm");
    const gens = await db.select().from(generations).where(eq(generations.productionId, prod.id));
    expect(gens.some((g) => g.kind.includes("video"))).toBe(false);
    const tl = (await editor.getTimelineById(ep.timelineId!))!;
    const pics = tl.data.tracks.find((t) => t.id === "video")!.clips;
    expect(pics.every((c) => c.type === "image")).toBe(true);
    expect(new Set(pics.map((c) => (c.type === "image" ? c.motion : null))).size).toBeGreaterThan(1);
    expect(tl.data.tracks.find((t) => t.id === "dialogue")!.clips.length).toBeGreaterThan(0);
    expect(tl.data.tracks.find((t) => t.id === "subtitles")!.clips.length).toBeGreaterThan(0);
    expect(ep.renderAssetId).toBeTruthy();
  }, 180_000);
});

describe("wp8: REST + previews", () => {
  it("POST /productions/:id/chat, GET /styles, previews job", async () => {
    const { createApiKey } = await import("@/server/apikeys");
    const key = (await createApiKey(USER, "wp8 tests")).key;
    const authed = (url: string, init: RequestInit = {}) => new Request(`http://localhost${url}`, { ...init, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" } });
    const chatRoute = await import("@/app/api/v1/productions/[id]/chat/route");
    const res = await chatRoute.POST(authed(`/api/v1/productions/${filmId}/chat`, { method: "POST", body: JSON.stringify({ message: "Give the heroine a loyal dog in the next episode" }) }), { params: Promise.resolve({ id: filmId }) });
    expect(res.status).toBe(202);
    const { messageId } = (await res.json()) as { messageId: string };
    await waitFor(async () => (await chat.chatTurnMessages(filmId, messageId)).some((m) => m.kind === "chat" && m.role === "director") || null, 60_000, "steer reply");
    const turn = await chat.chatTurnMessages(filmId, messageId);
    expect(turn.some((m) => (m.data as { tool?: string } | null)?.tool === "steer_story")).toBe(true);
    const bad = await chatRoute.POST(authed(`/api/v1/productions/${filmId}/chat`, { method: "POST", body: JSON.stringify({ message: "" }) }), { params: Promise.resolve({ id: filmId }) });
    expect(bad.status).toBe(400);

    // Previews (mock cards) for a couple of targets, then served by /styles and /presets.
    const { enqueuePreviews, getPreviewMap } = await import("@/server/previews");
    const { CAMERA_MOTIONS } = await import("@/lib/presets");
    const cam = CAMERA_MOTIONS[0]!.id;
    const job = await enqueuePreviews({ userId: USER, only: ["style:anime", `preset:${cam}`] });
    const { getJob } = await import("@/server/jobs");
    const finished = await waitFor(async () => {
      const j = await getJob(job.id);
      return j && ["succeeded", "failed"].includes(j.status) ? j : null;
    }, 90_000, "previews job");
    expect(finished.status, finished.error ?? "").toBe("succeeded");
    const map = await getPreviewMap();
    expect(map["style:anime"]?.mock).toBe(true);
    expect(map[`preset:${cam}`]?.kind).toBe("video");
    const { storage } = await import("@/server/storage");
    expect((await storage().stat(map["style:anime"]!.key))?.size).toBeGreaterThan(1000);

    const stylesRoute = await import("@/app/api/v1/styles/route");
    const sres = await stylesRoute.GET(new Request("http://localhost/api/v1/styles"), { params: Promise.resolve({}) });
    const body = (await sres.json()) as { styles: Array<{ id: string; previewUrl: string | null; pipeline: { mode: string } }> };
    expect(body.styles.length).toBeGreaterThanOrEqual(16);
    expect(body.styles.find((s) => s.id === "anime")?.previewUrl).toBeTruthy();
    expect(body.styles.find((s) => s.id === "narrated-stills")?.pipeline.mode).toBe("stills");
    const presets = await import("@/app/api/v1/presets/route");
    const pres = await presets.GET(new Request("http://localhost/api/v1/presets?kind=camera"), { params: Promise.resolve({}) });
    const pbody = (await pres.json()) as { presets: Array<{ id: string; previewUrl?: string }> };
    expect(pbody.presets.find((p) => p.id === cam)?.previewUrl).toBeTruthy();
  }, 150_000);
});
