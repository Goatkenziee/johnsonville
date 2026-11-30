/**
 * WP8 pure logic: the offline chat intent parser routing table, timeline surgery for chat
 * edits, episode progress weighting and the style catalog helpers.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { Timeline } from "@/lib/timeline/schema";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "wp8-pure-"));
process.env.MOCK_MODE = "always";
delete process.env.ANTHROPIC_API_KEY;

let parseIntents: typeof import("@/server/director/chat/offline").parseIntents;
let ops: typeof import("@/server/director/chat/timeline-ops");
let styles: typeof import("@/lib/director/styles");
let episodeProgress: typeof import("@/server/director/dto").episodeProgress;

beforeAll(async () => {
  ({ parseIntents } = await import("@/server/director/chat/offline"));
  ops = await import("@/server/director/chat/timeline-ops");
  styles = await import("@/lib/director/styles");
  ({ episodeProgress } = await import("@/server/director/dto"));
});

const CTX = { characters: [{ key: "mira", name: "Mira" }, { key: "narrator", name: "Narrator" }] };

describe("wp8: offline intent parser", () => {
  const table: Array<[string, string, Record<string, unknown>?]> = [
    ["make the music darker", "change_music", { mood: "darker, ominous, brooding" }],
    ["Swap the score for lofi piano in scene 2", "change_music", { sceneNumber: 2, instrumentation: "piano, lo-fi" }],
    ["music is too loud", "change_music", { volume: 0.18 }],
    ["cut scene 2 shorter", "edit_episode"],
    ["make shot 3 longer", "edit_episode"],
    ["remove shot 4", "edit_episode"],
    ["regenerate shot 2 with a sunrise", "regenerate_shot", { shotNumber: 2, videoPrompt: "a sunrise" }],
    ["redo the third shot using veo 3.1", "regenerate_shot", { shotNumber: 3, modelId: "veo-3.1" }],
    ["make it a stick figure explainer", "set_series_options", { styleId: "stick-figure-explainer" }],
    ["make it anime", "set_series_options", { styleId: "anime" }],
    ["turn it into a claymation look", "set_series_options", { styleId: "claymation" }],
    ["use nano banana pro to make a poster for this", "generate_image", { modelId: "nano-banana-pro", setAsCover: true }],
    ["generate a picture of Mira on the rooftop", "generate_image"],
    ["make a video clip of the city waking up", "generate_video"],
    ["make Mira's voice deeper and older", "change_voice", { characterKey: "mira" }],
    ["add a scene where Mira finds the key", "add_scene", { description: "Mira finds the key" }],
    ["pause", "control", { action: "pause" }],
    ["keep going with the next episode", "control", { action: "start_next_episode" }],
    ["make it an infinite series with 90 second episodes", "set_series_options", { mode: "infinite", episodeSeconds: 90 }],
    ["turn subtitles off", "edit_episode"],
    ["make it black and white", "edit_episode"],
    ["Mira should betray her brother later", "steer_story", { scope: "next_episode" }],
  ];
  for (const [text, tool, expected] of table) {
    it(`"${text}" -> ${tool}`, () => {
      const calls = parseIntents(text, CTX);
      const call = calls.find((c) => c.name === tool);
      expect(call, JSON.stringify(calls)).toBeTruthy();
      if (expected) expect(call!.input).toMatchObject(expected);
    });
  }

  it("builds structured edit ops", () => {
    const [call] = parseIntents("cut scene 2 shorter", CTX);
    expect(call!.input.ops).toEqual([{ type: "trim", target: { sceneNumber: 2 }, endSec: 2 }]);
    const [grade] = parseIntents("make it black and white", CTX);
    expect((grade!.input.ops as Array<{ grade?: string }>)[0]!.grade).toBe("black_and_white");
    const [subs] = parseIntents("turn subtitles off", CTX);
    expect((subs!.input.ops as Array<{ type: string; enabled?: boolean }>)[0]).toEqual({ type: "subtitles", enabled: false });
    const [ext] = parseIntents("make shot 3 longer", CTX);
    expect((ext!.input.ops as Array<{ endSec?: number }>)[0]!.endSec).toBeLessThan(0);
  });

  it("can route one message to several tools", () => {
    const calls = parseIntents("make it anime and make the music more epic", CTX).map((c) => c.name);
    expect(calls).toContain("change_music");
  });
});

function tl(): Timeline {
  const pic = (id: string, shotId: string, start: number, len: number) => ({ id, type: "video" as const, startMs: start, shotId, label: id, assetId: `a_${id}`, inMs: 0, outMs: len, speed: 1, volume: 1, useSourceAudio: true, fit: "cover" as const });
  return {
    version: 1,
    width: 1280,
    height: 720,
    fps: 24,
    background: "#000",
    markers: [{ atMs: 0, label: "Scene 1" }],
    tracks: [
      { id: "video", type: "video", name: "Picture", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: [pic("v-a", "s1", 0, 4000), pic("v-b", "s2", 4000, 3000), pic("v-c", "s3", 7000, 5000)] },
      { id: "dialogue", type: "audio", name: "Dialogue", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: [{ id: "d-b-0", type: "audio", startMs: 4300, shotId: "s2", assetId: "tts", inMs: 0, outMs: 1500, volume: 1, fadeInMs: 0, fadeOutMs: 40, role: "dialogue" }] },
      { id: "music", type: "audio", name: "Music", muted: false, locked: false, volume: 1, duckUnderDialogue: true, clips: [{ id: "m-0", type: "audio", startMs: 0, assetId: "mus", inMs: 0, outMs: 12000, volume: 0.35, fadeInMs: 0, fadeOutMs: 0, role: "music" }] },
      { id: "subtitles", type: "subtitle", name: "Subtitles", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: [{ id: "sub", type: "subtitle", startMs: 4300, endMs: 5800, text: "Hello", shotId: "s2" }] },
    ],
  };
}
const opCtx = () => ({ sceneOf: new Map([["s1", 0], ["s2", 1], ["s3", 1]]), keyOf: new Map([["s1", "a"], ["s2", "b"], ["s3", "c"]]), sourceMs: new Map([["a_v-c", 6000]]) });

describe("wp8: timeline ops", () => {
  it("trims a scene and ripples the shot's dialogue / subtitles", () => {
    const r = ops.applyTimelineOps(tl(), [{ type: "trim", target: { sceneNumber: 2 }, endSec: 2 }], opCtx());
    expect(r.applied).toHaveLength(1);
    const pics = ops.pictureClips(r.timeline);
    expect(pics.map((c) => ops.clipLength(c))).toEqual([4000, 2000, 4000]);
    expect(pics[2]!.startMs).toBe(6000);
    // Music clamped to the new length (10 s).
    const music = r.timeline.tracks.find((t) => t.id === "music")!.clips[0]!;
    expect(music.type === "audio" && music.outMs).toBe(10_000);
  });

  it("removes, reorders and extends within the source", () => {
    let r = ops.applyTimelineOps(tl(), [{ type: "remove", target: { shotNumber: 2 } }], opCtx());
    expect(ops.pictureClips(r.timeline).map((c) => c.id)).toEqual(["v-a", "v-c"]);
    expect(r.timeline.tracks.find((t) => t.id === "dialogue")!.clips).toHaveLength(0);
    expect(r.timeline.tracks.find((t) => t.id === "subtitles")!.clips).toHaveLength(0);
    r = ops.applyTimelineOps(tl(), [{ type: "reorder", target: { shotNumber: 3 }, toPosition: 1 }], opCtx());
    expect(ops.pictureClips(r.timeline).map((c) => c.id)).toEqual(["v-c", "v-a", "v-b"]);
    const dlg = r.timeline.tracks.find((t) => t.id === "dialogue")!.clips[0]!;
    expect(dlg.startMs).toBe(5000 + 4000 + 300);
    r = ops.applyTimelineOps(tl(), [{ type: "trim", target: { shotKey: "c" }, endSec: -3 }], opCtx());
    expect(ops.clipLength(ops.pictureClips(r.timeline)[2]!)).toBe(6000); // capped at the source length
  });

  it("grades, changes speed, titles, subtitles and music volume", () => {
    const r = ops.applyTimelineOps(
      tl(),
      [
        { type: "color_grade", grade: "black_and_white" },
        { type: "speed", target: { shotNumber: 1 }, speed: 0.5 },
        { type: "title_card", text: "The Key" },
        { type: "subtitles", enabled: false },
        { type: "music_volume", volume: 0.6 },
      ],
      opCtx(),
    );
    expect(r.skipped).toEqual([]);
    const pics = ops.pictureClips(r.timeline);
    expect(pics.every((c) => c.color?.saturation === 0)).toBe(true);
    expect(ops.clipLength(pics[0]!)).toBe(8000);
    expect(r.timeline.tracks.find((t) => t.type === "text")!.clips[0]).toMatchObject({ text: "The Key" });
    expect(r.timeline.tracks.find((t) => t.id === "subtitles")!.muted).toBe(true);
    const music = r.timeline.tracks.find((t) => t.id === "music")!.clips[0]!;
    expect(music.type === "audio" && music.volume).toBe(0.6);
  });

  it("reports bad targets instead of throwing", () => {
    const r = ops.applyTimelineOps(tl(), [{ type: "remove", target: { shotNumber: 9 } }], opCtx());
    expect(r.applied).toEqual([]);
    expect(r.skipped[0]).toMatch(/shot 9/);
  });

  it("splices new material and replaces music", () => {
    const insert: Timeline = { ...tl(), tracks: [{ id: "video", type: "video", name: "P", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: [{ id: "x", type: "image", startMs: 0, assetId: "img", durationMs: 2000, fit: "cover", motion: "zoom_in" }] }] };
    const t = ops.spliceTimeline(tl(), insert, ops.insertionPoint(tl(), 1), "ins");
    expect(ops.pictureClips(t).map((c) => c.id)).toEqual(["v-a", "ins-x", "v-b", "v-c"]);
    expect(ops.pictureClips(t)[2]!.startMs).toBe(6000);
    const m = ops.replaceMusic(tl(), "new-music", 30_000);
    const clips = m.tracks.find((x) => x.id === "music")!.clips;
    expect(clips).toHaveLength(1);
    expect(clips[0]).toMatchObject({ assetId: "new-music", outMs: 12_000 });
    const scene = ops.replaceMusic(tl(), "scene-music", 30_000, { fromMs: 4000, toMs: 12_000 });
    const sc = scene.tracks.find((x) => x.id === "music")!.clips;
    expect(sc.map((c) => (c.type === "audio" ? [c.assetId, c.startMs, c.outMs - c.inMs] : null))).toEqual([
      ["mus", 0, 4000],
      ["scene-music", 4000, 8000],
    ]);
  });
});

describe("wp8: episode progress", () => {
  const spec = (sec: number) => ({ durationSec: sec }) as never;
  it("weights script 10%, shots 70%, edit 10%, render 10%", () => {
    const shots = [
      { status: "ready" as const, durationMs: 4000, spec: spec(4) },
      { status: "animating" as const, durationMs: null, spec: spec(4) },
      { status: "pending" as const, durationMs: null, spec: spec(4) },
      { status: "skipped" as const, durationMs: null, spec: spec(4) },
    ];
    const p = episodeProgress({ status: "generating", script: {} as never, durationMs: null }, shots, 60);
    expect(p.shotsTotal).toBe(3);
    expect(p.shotsReady).toBe(1);
    expect(p.producedSeconds).toBe(4);
    expect(p.targetSeconds).toBe(60);
    expect(p.progress).toBeCloseTo(0.1 + (0.7 * 1.4) / 3, 3);
    expect(p.stage).toBe("Filming 1/3 shots");
    expect(episodeProgress({ status: "planned", script: null, durationMs: null }, [], 60)).toMatchObject({ progress: 0, stage: "Writing the script" });
    expect(episodeProgress({ status: "editing", script: {} as never, durationMs: null }, shots, 60).progress).toBeCloseTo(0.85, 3);
    expect(episodeProgress({ status: "rendering", script: {} as never, durationMs: null }, shots, 60).progress).toBeCloseTo(0.95, 3);
    expect(episodeProgress({ status: "published", script: {} as never, durationMs: 58_400 }, shots, 60)).toMatchObject({ progress: 1, producedSeconds: 58.4, stage: "Published" });
  });
});

describe("wp8: styles", () => {
  it("has a complete catalog", () => {
    expect(styles.STYLES.length).toBeGreaterThanOrEqual(16);
    expect(new Set(styles.STYLES.map((s) => s.id)).size).toBe(styles.STYLES.length);
    for (const id of ["narrated-stills", "stick-figure-explainer", "adult-animated-sitcom", "anime", "cinematic-live-action", "documentary-archival", "true-crime-narration", "horror-narration", "claymation", "watercolor-storybook", "comic-motion", "noir", "retro-vhs", "3d-animated-family", "vertical-short", "music-video-montage"]) {
      expect(styles.getStyle(id), id).toBeTruthy();
    }
    for (const s of styles.STYLES) {
      expect(s.promptPrefix.length).toBeGreaterThan(20);
      expect(s.sampleTopic).toBeTruthy();
      if (s.pipeline.mode === "stills") expect(s.recommendedModels.video).toBeNull();
    }
  });

  it("applies settings, prompts and the format overlay", async () => {
    const { productionSettingsSchema } = await import("@/lib/director/schema");
    const base = productionSettingsSchema.parse({});
    const s = styles.applyStyleToSettings(base, "stick-figure-explainer");
    expect(s.styleId).toBe("stick-figure-explainer");
    expect(s.render.burnSubtitles).toBe(true);
    expect(s.audio.subtitles).toBe(true);
    expect(styles.isStillsStyle(s)).toBe(true);
    expect(styles.styleText({ style: "pastel", settings: s })).toMatch(/stick figure.*pastel/i);
    const spec = styles.styleFormatOverlay(null, "narrated-stills");
    expect(spec?.narration.enabled).toBe(true);
    expect(spec?.editing.captions.enabled).toBe(true);
    expect(styles.styleFormatOverlay(null, "anime")).toBeNull();
    expect(styles.matchStyle("can you do it in a retro VHS look")?.id).toBe("retro-vhs");
  });
});
