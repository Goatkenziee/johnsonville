/**
 * WP7: formats ("make videos like this") + readiness on the offline mock provider.
 *  - format.analyze: an uploaded clip becomes a ready FormatSpec (heuristic path, no Claude)
 *  - a production with formatId plans bible + script from the spec (pacing, narration, captions)
 *  - readiness reports offline vs missing vs ready correctly and names the keys to add
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerHandle } from "@/server/jobs/worker";

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "wp7-fmt-"));
process.env.DATA_DIR = DATA_DIR;
process.env.WORKER_MODE = "off";
process.env.MOCK_MODE = "always";
process.env.SIGNUP_CREDITS = "1000";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.FAL_KEY;
delete process.env.YOUTUBE_API_KEY;

const USER = "usr_wp7fmt";

let formats: typeof import("@/server/formats");
let readiness: typeof import("@/server/formats/readiness");
let director: typeof import("@/server/director");
let planner: typeof import("@/server/director/planner");
let store: typeof import("@/server/director/store");
let fmtLib: typeof import("@/lib/director/format");
let schema: typeof import("@/server/db/schema");
let db: typeof import("@/server/db").db;
let envMod: typeof import("@/server/env");
let worker: WorkerHandle | null = null;

function makeClip(file: string): void {
  // 8 s: four 2 s colour segments (3 hard cuts) with a sine tone so the clip has audio.
  const colors = ["red", "blue", "green", "yellow"];
  const inputs = colors.flatMap((c) => ["-f", "lavfi", "-t", "2", "-i", `color=c=${c}:s=320x568:r=24`]);
  const concat = `${colors.map((_, i) => `[${i}:v]`).join("")}concat=n=4:v=1:a=0[v]`;
  execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...inputs, "-f", "lavfi", "-t", "8", "-i", "sine=frequency=440:sample_rate=48000", "-filter_complex", concat, "-map", "[v]", "-map", "4:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", file], { stdio: "pipe" });
}

async function waitFormat(id: string, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = await formats.loadFormat(id);
    if (row && row.status !== "analyzing") return row;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("format did not finish analyzing");
}

beforeAll(async () => {
  const { boot } = await import("@/server/boot");
  await boot({ startWorker: false });
  db = (await import("@/server/db")).db;
  schema = await import("@/server/db/schema");
  envMod = await import("@/server/env");
  formats = await import("@/server/formats");
  readiness = await import("@/server/formats/readiness");
  director = await import("@/server/director");
  planner = await import("@/server/director/planner");
  store = await import("@/server/director/store");
  fmtLib = await import("@/lib/director/format");
  await db.insert(schema.user).values({ id: USER, name: "WP7", email: "wp7fmt@example.com", emailVerified: true });
  await (await import("@/server/credits")).ensureWallet(USER);
});

afterAll(async () => {
  await worker?.stop(10_000);
});

describe("format library + schema", () => {
  it("ships 8-10 valid, distinct starter formats", () => {
    expect(fmtLib.FORMAT_LIBRARY.length).toBeGreaterThanOrEqual(8);
    expect(fmtLib.FORMAT_LIBRARY.length).toBeLessThanOrEqual(10);
    expect(new Set(fmtLib.FORMAT_LIBRARY.map((f) => f.slug)).size).toBe(fmtLib.FORMAT_LIBRARY.length);
    for (const f of fmtLib.FORMAT_LIBRARY) {
      expect(fmtLib.formatSpecSchema.safeParse(f.spec).success, f.slug).toBe(true);
      expect(f.spec.structure.beats.length).toBeGreaterThanOrEqual(4);
    }
  });

  it("derives shot durations from the pacing stats", () => {
    const fast = fmtLib.getLibraryFormat("beat-canvas")!.spec;
    const slow = fmtLib.getLibraryFormat("moonbeam-bedtime")!.spec;
    const a = fmtLib.formatShotDurations(fast, 60);
    const b = fmtLib.formatShotDurations(slow, 60);
    expect(a.reduce((x, y) => x + y, 0)).toBeCloseTo(60, 0);
    expect(a.length).toBeGreaterThan(b.length * 2);
    expect(Math.max(...b)).toBeLessThanOrEqual(12);
  });
});

describe("format.analyze (mock mode)", () => {
  it("turns an uploaded clip into a ready spec", async () => {
    const { startWorker } = await import("@/server/jobs/worker");
    worker = startWorker({ concurrency: 4, heavyConcurrency: 2, idleIntervalMs: 150 });
    const clip = path.join(DATA_DIR, "ref.mp4");
    makeClip(clip);
    const { createAssetFromFile } = await import("@/server/assets");
    const asset = await createAssetFromFile(clip, { userId: USER, kind: "video", mime: "video/mp4", source: "upload", processNow: true });

    const row = await formats.createFormat({ userId: USER, assetId: asset.id, notes: "Keep the fast colour-block cuts" });
    expect(row.status).toBe("analyzing");
    expect(row.sourcePlatform).toBe("upload");
    const done = await waitFormat(row.id);

    expect(done.status, done.error ?? "").toBe("ready");
    expect(fmtLib.formatSpecSchema.safeParse(done.spec).success).toBe(true);
    const spec = done.spec!;
    expect(done.sourceMeta.analyzer).toBe("heuristic");
    expect(done.sourceMeta.stats?.sceneCuts).toBeGreaterThanOrEqual(1);
    // Measured pacing wins: 8 s with >=1 cut => average shot well under 8 s.
    expect(spec.visual.shotLengthAvgSec).toBeCloseTo(done.sourceMeta.stats!.avgShotSec!, 1);
    expect(spec.aspectRatio).toBe("9:16"); // portrait clip
    expect(spec.length.typicalSec).toBe(8);
    expect(spec.narration.enabled).toBe(false); // mock STT found no speech
    expect(spec.doList.join(" ")).toContain("fast colour-block cuts");
    const dto = formats.toFormatDTO(done, USER);
    expect(dto.isOwner).toBe(true);
    expect(dto.spec?.name).toBeTruthy();
  });

  it("detects narration when speech is found", async () => {
    const clip = path.join(DATA_DIR, "ref2.mp4");
    makeClip(clip);
    const transcript = Array.from({ length: 40 }, (_, i) => (i % 9 === 0 ? "I" : `word${i}`)).join(" ");
    const { createAssetFromFile } = await import("@/server/assets");
    const asset = await createAssetFromFile(clip, { userId: USER, kind: "video", mime: "video/mp4", source: "upload", processNow: true, metadata: { transcript } });
    const row = await formats.createFormat({ userId: USER, assetId: asset.id, name: "My narrated reference" });
    const done = await waitFormat(row.id);
    expect(done.status, done.error ?? "").toBe("ready");
    expect(done.name).toBe("My narrated reference");
    expect(done.spec!.narration.enabled).toBe(true);
    expect(done.sourceMeta.transcript).toContain("word1");
    expect(done.spec!.narration.wpm).toBeGreaterThanOrEqual(90);
  });

  it("builds a spec from notes alone and rejects bad inputs", async () => {
    const row = await formats.createFormat({ userId: USER, notes: "Calm horror story narration over empty rooms, daily" });
    const done = await waitFormat(row.id);
    expect(done.status).toBe("ready");
    expect(done.spec!.genre).toMatch(/horror/);
    await expect(formats.createFormat({ userId: USER, url: "ftp://nope" })).rejects.toThrow(/http/);
    await expect(formats.createFormat({ userId: USER, assetId: "ast_missing" })).rejects.toThrow(/not found/i);
  });

  it("copies a library format and supports edits + visibility rules", async () => {
    const row = await formats.createFormat({ userId: USER, libraryId: "builtin:lantern-tales" });
    expect(row.status).toBe("ready");
    const updated = await formats.updateFormat(row.id, USER, { name: "Mine", spec: { narration: { ...row.spec!.narration, wpm: 120 } } });
    expect(updated.name).toBe("Mine");
    expect(updated.spec!.narration.wpm).toBe(120);
    expect(updated.spec!.name).toBe("Mine");
    expect(await formats.resolveFormat(row.id, "usr_other")).toBeNull();
    await formats.updateFormat(row.id, USER, { isPublic: true });
    expect((await formats.resolveFormat(row.id, "usr_other"))?.spec.narration.wpm).toBe(120);
    const list = await formats.listFormats(USER);
    expect(list.items.some((f) => f.id === row.id)).toBe(true);
    expect(list.items.filter((f) => f.builtin).length).toBe(fmtLib.FORMAT_LIBRARY.length);
  });
});

describe("production with formatId", () => {
  async function stop(id: string) {
    await db.update(schema.productions).set({ status: "stopped" }).where((await import("drizzle-orm")).eq(schema.productions.id, id));
  }

  it("plans bible + script from a narrated format", async () => {
    const { createProductionSchema } = await import("@/lib/director/schema");
    const row = await formats.createFormat({ userId: USER, libraryId: "lantern-tales" });
    const before = row.usesCount;
    const prod = await director.createProduction(USER, createProductionSchema.parse({ prompt: "A lighthouse keeper finds a lantern that glows by itself", formatId: row.id, targetEpisodeSeconds: 60 }));
    await stop(prod.id);
    expect(prod.formatId).toBe(row.id);
    expect((await formats.loadFormat(row.id))!.usesCount).toBe(before + 1);
    const spec = row.spec!;
    // Captions are off in this format, narration on -> TTS stays on, burn-in off.
    expect(prod.settings.audio.dialogue).toBe(true);
    expect(prod.settings.render.burnSubtitles).toBe(false);

    const fresh = (await store.loadProduction(prod.id))!;
    const bible = await planner.planBible(fresh, { linked: [], images: [] });
    expect(bible.characters.some((c) => c.key === "narrator")).toBe(true);
    expect(bible.visualStyle.summary).toContain("Cinematic");
    expect(bible.genre).toBe(spec.genre);

    const script = await planner.planEpisode(fresh, bible, { episodeIndex: 0, memory: fresh.memory, steering: [] });
    const total = script.shots.reduce((a, s) => a + s.durationSec, 0);
    expect(Math.abs(total - 60)).toBeLessThan(8);
    const avg = total / script.shots.length;
    expect(avg).toBeGreaterThan(spec.visual.shotLengthAvgSec - 2);
    expect(avg).toBeLessThan(spec.visual.shotLengthAvgSec + 2);
    for (const shot of script.shots) {
      const narr = shot.dialogue.find((d) => d.characterKey === "narrator");
      expect(narr, shot.key).toBeTruthy();
      const words = narr!.line.split(/\s+/).length;
      expect(words).toBeLessThanOrEqual(Math.ceil((spec.narration.wpm / 60) * shot.durationSec));
      expect(shot.characters).not.toContain("narrator");
    }
    // Beat structure -> scenes; the hook beat comes first.
    expect(script.scenes[0]!.summary).toContain(spec.structure.beats[0]!.name);
    expect(script.endHook).toContain(spec.hooks.endHook);
    // Series / infinite episodes keep the recipe: episode 2 is planned in format too.
    const ep2 = await planner.planEpisode(fresh, bible, { episodeIndex: 1, memory: fresh.memory, steering: [] });
    expect(ep2.shots.every((s) => s.dialogue.some((d) => d.characterKey === "narrator"))).toBe(true);
  });

  it("follows a no-voice, captioned, fast format and resolves built-ins", async () => {
    const { createProductionSchema } = await import("@/lib/director/schema");
    const prod = await director.createProduction(USER, createProductionSchema.parse({ prompt: "A neon runner crosses three cities to the beat", formatId: "builtin:beat-canvas", targetEpisodeSeconds: 30 }));
    await stop(prod.id);
    expect(prod.settings.audio.dialogue).toBe(false);
    expect(prod.formatId).toBe("builtin:beat-canvas");
    const fresh = (await store.loadProduction(prod.id))!;
    const bible = await planner.planBible(fresh, { linked: [], images: [] });
    expect(bible.characters.some((c) => c.key === "narrator")).toBe(false);
    const script = await planner.planEpisode(fresh, bible, { episodeIndex: 0, memory: fresh.memory, steering: [] });
    const spec = fmtLib.getLibraryFormat("beat-canvas")!.spec;
    const avg = script.shots.reduce((a, s) => a + s.durationSec, 0) / script.shots.length;
    expect(avg).toBeLessThan(3.5);
    expect(avg).toBeGreaterThan(spec.visual.shotLengthAvgSec - 1);
    expect(script.shots.every((s) => s.dialogue.length === 0)).toBe(true);
    await expect(director.createProduction(USER, createProductionSchema.parse({ prompt: "x y z", formatId: "fmt_missing" }))).rejects.toThrow(/not found/i);
  });

  it("names an untitled film from its prompt offline, and keeps a title the user gave", async () => {
    const { createProductionSchema } = await import("@/lib/director/schema");
    const untitled = await director.createProduction(USER, createProductionSchema.parse({ prompt: "A night bus driver keeps picking up the same passenger, who always gets off at a stop that does not exist" }));
    await stop(untitled.id);
    const fresh = (await store.loadProduction(untitled.id))!;
    expect(fresh.title).toBe("Untitled production");
    const bible = await planner.planBible(fresh, { linked: [], images: [] });
    expect(bible.title).not.toMatch(/untitled/i);
    expect(bible.title.toLowerCase()).toMatch(/passenger|bus|stop/);

    const titled = await director.createProduction(USER, createProductionSchema.parse({ prompt: "A lighthouse keeper finds a door in the sea", title: "Saltwater Door" }));
    await stop(titled.id);
    const named = await planner.planBible((await store.loadProduction(titled.id))!, { linked: [], images: [] });
    expect(named.title).toBe("Saltwater Door");
  });

  it("applies caption flags from the spec", async () => {
    const { applyFormatToSettings } = await import("@/server/formats");
    const { productionSettingsSchema } = await import("@/lib/director/schema");
    const base = productionSettingsSchema.parse({});
    const spec = fmtLib.getLibraryFormat("midnight-confession")!.spec;
    expect(spec.editing.captions.enabled).toBe(true);
    const s = applyFormatToSettings(base, spec);
    expect(s.render.burnSubtitles).toBe(true);
    expect(s.audio.subtitles).toBe(true);
  });
});

describe("readiness", () => {
  it("reports offline steps with the keys that unlock them (mock mode)", async () => {
    const r = await readiness.computeReadiness(USER, { mode: "film", minutes: 5 });
    expect(r.offlinePossible).toBe(true);
    expect(r.steps.map((s) => s.key)).toEqual(["story", "images", "video", "dialogue", "voices", "music", "sfx", "lipsync", "edit", "render"]);
    const by = Object.fromEntries(r.steps.map((s) => [s.key, s]));
    expect(by.story!.status).toBe("offline");
    expect(by.story!.requiredKeys).toContain("ANTHROPIC_API_KEY");
    for (const k of ["images", "video", "voices", "music", "sfx"] as const) {
      expect(by[k]!.status, k).toBe("offline");
      expect(by[k]!.model, k).toBeTruthy();
      expect(by[k]!.fixHref, k).toMatch(/^\/app\/integrations#(providers|mcp)$/);
    }
    expect(by.video!.requiredKeys.length).toBeGreaterThan(0);
    expect(by.edit!.status).toBe("ready");
    expect(by.render!.status).toBe("ready");
    expect(r.estimate.credits).toBeGreaterThan(0);
    expect(r.estimate.usdApprox).toBeCloseTo(r.estimate.credits / 100, 2);
    expect(r.estimate.minutes).toBeGreaterThan(0);
  });

  it("reports missing when nothing can run a step, ready once a real key exists", async () => {
    const env = envMod.env as { MOCK_MODE: string; FAL_KEY?: string };
    const prev = { mock: env.MOCK_MODE, fal: env.FAL_KEY };
    try {
      env.MOCK_MODE = "never";
      const none = await readiness.computeReadiness(USER, { mode: "film" });
      for (const s of none.steps.filter((x) => ["images", "video", "voices", "music", "sfx"].includes(x.key))) {
        expect(s.status, s.key).toBe("missing");
        expect(s.why).toMatch(/Add/);
      }
      expect(none.offlinePossible).toBe(true);

      env.FAL_KEY = "test-key";
      const keyed = await readiness.computeReadiness(USER, { mode: "film" });
      const by = Object.fromEntries(keyed.steps.map((s) => [s.key, s]));
      expect(by.images!.status).toBe("ready");
      expect(by.video!.status).toBe("ready");
      expect(by.video!.model!.provider).toBe("fal");
      expect(by.video!.requiredKeys).toEqual([]);
    } finally {
      env.MOCK_MODE = prev.mock;
      env.FAL_KEY = prev.fal;
    }
  });

  it("marks voice steps optional for formats without speech and validates formatId", async () => {
    const silent = await readiness.computeReadiness(USER, { mode: "short", formatId: "builtin:beat-canvas" });
    const voices = silent.steps.find((s) => s.key === "voices")!;
    expect(voices.required).toBe(false);
    expect(voices.why).toMatch(/Not needed/);
    const narrated = await readiness.computeReadiness(USER, { mode: "short", formatId: "builtin:lantern-tales" });
    expect(narrated.steps.find((s) => s.key === "voices")!.required).toBe(true);
    expect(silent.formatId).toBe("builtin:beat-canvas");
    await expect(readiness.computeReadiness(USER, { mode: "short", formatId: "fmt_nope" })).rejects.toThrow(/not found/i);
  });

  it("prices a 15 s film as 15 s", async () => {
    const quarter = await readiness.computeReadiness(USER, { mode: "short", minutes: 0.25 });
    const half = await readiness.computeReadiness(USER, { mode: "short", minutes: 0.5 });
    expect(quarter.minutes).toBe(0.25);
    expect(quarter.estimate.credits).toBeGreaterThan(0);
    expect(quarter.estimate.credits).toBeLessThan(half.estimate.credits);
  });

  it("drops music and speech from the plan and the price when they are switched off", async () => {
    const full = await readiness.computeReadiness(USER, { mode: "film", minutes: 1 });
    const noMusic = await readiness.computeReadiness(USER, { mode: "film", minutes: 1, music: false });
    const silent = await readiness.computeReadiness(USER, { mode: "film", minutes: 1, dialogue: false });
    const step = (r: typeof full, key: string) => r.steps.find((s) => s.key === key)!;

    expect(step(full, "music").required).toBe(true);
    expect(step(noMusic, "music").required).toBe(false);
    expect(step(noMusic, "music").why).toMatch(/^Turned off for this production/);
    expect(noMusic.estimate.credits).toBeLessThan(full.estimate.credits);

    for (const key of ["dialogue", "voices", "lipsync"]) {
      expect(step(full, key).required, key).toBe(true);
      expect(step(silent, key).required, key).toBe(false);
      expect(step(silent, key).why, key).toMatch(/^Turned off for this production/);
    }
    expect(step(silent, "music").required).toBe(true);
    expect(silent.estimate.credits).toBeLessThan(full.estimate.credits);
  });
});
