/**
 * WP5 end-to-end: real FFmpeg renders of generated clips, the render job, the live HLS
 * channel and the REST / stream routes, on PGlite in a throwaway DATA_DIR.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "wp5-e2e-"));
process.env.DATA_DIR = DATA_DIR;
process.env.WORKER_MODE = "off";
process.env.APP_URL = "http://localhost:3000";

const FIXTURES = path.join(DATA_DIR, "fixtures");

function ff(args: string[]): void {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(" ")} failed: ${r.stderr}`);
}

interface ProbeJson {
  format: { duration?: string };
  streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number; profile?: string; nb_read_frames?: string; sample_rate?: string }>;
}

function probe(file: string, countFrames = false): ProbeJson {
  const args = ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", ...(countFrames ? ["-count_frames"] : []), file];
  const r = spawnSync("ffprobe", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffprobe failed: ${r.stderr}`);
  return JSON.parse(r.stdout) as ProbeJson;
}

/** Mean level (dB) of a time window after a filter chain. */
function meanVolume(file: string, startSec: number, durSec: number, filter: string): number {
  const r = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-nostats", "-ss", String(startSec), "-t", String(durSec), "-i", file, "-af", `${filter},volumedetect`, "-f", "null", "-"],
    { encoding: "utf8" },
  );
  const m = /mean_volume: (-?[\d.]+) dB/.exec(r.stderr);
  if (!m) throw new Error(`volumedetect failed: ${r.stderr.slice(-500)}`);
  return Number(m[1]);
}

function integratedLoudness(file: string): number {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" });
  const m = /Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/.exec(r.stderr);
  if (!m) throw new Error(`ebur128 failed: ${r.stderr.slice(-500)}`);
  return Number(m[1]);
}

const tone = (freq: number, amp: number, dur: number, rate = 48000) => `aevalsrc=${amp}*sin(2*PI*${freq}*t):s=${rate}:d=${dur}`;

let dbm: typeof import("@/server/db");
let schema: typeof import("@/server/db/schema");
let assets: typeof import("@/server/assets");
let editor: typeof import("@/server/editor");
let renderMod: typeof import("@/server/editor/render");
let storageMod: typeof import("@/server/storage");
let tlSchema: typeof import("@/lib/timeline/schema");

const OWNER = "usr_wp5owner0000001";
const OTHER = "usr_wp5other000001";
const ids: Record<string, string> = {};
const results: Record<string, string> = {};

async function localPath(assetId: string): Promise<string> {
  const row = await assets.getAsset(assetId);
  if (!row) throw new Error(`asset ${assetId} missing`);
  return (await storageMod.storage().toLocalFile(row.storageKey)).path;
}

beforeAll(async () => {
  fs.mkdirSync(FIXTURES, { recursive: true });
  const f = (n: string) => path.join(FIXTURES, n);
  ff(["-f", "lavfi", "-i", "testsrc2=s=640x360:r=24:d=2.5", "-f", "lavfi", "-i", tone(2000, 0.2, 2.5), "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", f("a.mp4")]);
  ff(["-f", "lavfi", "-i", "testsrc=s=640x360:r=30:d=2.5", "-c:v", "libx264", "-preset", "ultrafast", f("b.mp4")]);
  ff(["-f", "lavfi", "-i", "smptebars=s=640x360:r=25:d=2.5", "-f", "lavfi", "-i", tone(3000, 0.2, 2.5, 44100), "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", f("c.mp4")]);
  ff(["-f", "lavfi", "-i", tone(220, 0.3, 8), "-c:a", "pcm_s16le", f("music.wav")]);
  ff(["-f", "lavfi", "-i", tone(1000, 0.5, 1.5), "-c:a", "pcm_s16le", f("line.wav")]);
  ff(["-f", "lavfi", "-i", "testsrc2=s=1024x768:r=1:d=1", "-frames:v", "1", f("still.png")]);
  ff(["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=14", "-f", "lavfi", "-i", tone(440, 0.2, 14), "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", f("ep2.mp4")]);
  ff(["-f", "lavfi", "-i", "color=c=red:s=320x180:r=24:d=1", "-c:v", "libx264", "-preset", "ultrafast", f("private.mp4")]);
  ff(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=24:d=2", "-f", "lavfi", "-i", tone(300, 0.2, 3), "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", f("longaudio.mp4")]);

  dbm = await import("@/server/db");
  await dbm.ensureMigrated();
  schema = await import("@/server/db/schema");
  assets = await import("@/server/assets");
  editor = await import("@/server/editor");
  renderMod = await import("@/server/editor/render");
  storageMod = await import("@/server/storage");
  tlSchema = await import("@/lib/timeline/schema");

  await dbm.db.insert(schema.user).values([
    { id: OWNER, name: "Owner", email: "owner@wp5.test" },
    { id: OTHER, name: "Other", email: "other@wp5.test" },
  ]);
  const fixtures: Array<[string, string, "video" | "audio" | "image", string, string]> = [
    ["a", "a.mp4", "video", "video/mp4", OWNER],
    ["b", "b.mp4", "video", "video/mp4", OWNER],
    ["c", "c.mp4", "video", "video/mp4", OWNER],
    ["music", "music.wav", "audio", "audio/wav", OWNER],
    ["line", "line.wav", "audio", "audio/wav", OWNER],
    ["still", "still.png", "image", "image/png", OWNER],
    ["ep2", "ep2.mp4", "video", "video/mp4", OWNER],
    ["private", "private.mp4", "video", "video/mp4", OTHER],
    ["longaudio", "longaudio.mp4", "video", "video/mp4", OWNER],
  ];
  for (const [key, file, kind, mime, owner] of fixtures) {
    const row = await assets.createAssetFromFile(f(file), { userId: owner, kind, mime, source: "upload", processNow: true });
    ids[key] = row.id;
  }
}, 180_000);

afterAll(async () => {
  await dbm?.closeDb();
  // Don't leak this file's boot shim / storage singleton (bound to DATA_DIR) if isolation is off.
  const g = globalThis as { __everreelBoot?: unknown; __everreelStorage?: unknown };
  delete g.__everreelBoot;
  delete g.__everreelStorage;
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

function filmTimeline() {
  return tlSchema.timelineSchema.parse({
    width: 640,
    height: 360,
    fps: 24,
    tracks: [
      {
        id: "v1",
        type: "video",
        name: "Picture",
        clips: [
          { id: "A", type: "video", assetId: ids.a, startMs: 0, inMs: 0, outMs: 2000 },
          { id: "B", type: "video", assetId: ids.b, startMs: 2000, inMs: 0, outMs: 2000, transitionIn: { type: "dissolve", durationMs: 500 } },
          { id: "C", type: "video", assetId: ids.c, startMs: 4000, inMs: 0, outMs: 2000, fit: "contain" },
        ],
      },
      {
        id: "mus",
        type: "audio",
        name: "Music",
        duckUnderDialogue: true,
        clips: [
          { id: "M", type: "audio", assetId: ids.music, startMs: 0, inMs: 0, outMs: 6000, role: "music", volume: 0.8, fadeInMs: 200, fadeOutMs: 500 },
        ],
      },
      {
        id: "dlg",
        type: "audio",
        name: "Dialogue",
        clips: [{ id: "L", type: "audio", assetId: ids.line, startMs: 2500, inMs: 0, outMs: 1500, role: "dialogue" }],
      },
      {
        id: "subs",
        type: "subtitle",
        name: "Subtitles",
        clips: [
          { id: "S1", type: "subtitle", startMs: 2500, endMs: 4000, text: "Where were you?", speaker: "MAYA" },
          { id: "S2", type: "subtitle", startMs: 4200, endMs: 5800, text: "Out by the signal tower." },
        ],
      },
      {
        id: "titles",
        type: "text",
        name: "Titles",
        clips: [{ id: "T", type: "text", startMs: 0, endMs: 1800, text: "The Signal", style: "title" }],
      },
    ],
  });
}

function chunkedTimeline() {
  return tlSchema.timelineSchema.parse({
    width: 640,
    height: 360,
    fps: 25,
    tracks: [
      {
        id: "v1",
        type: "video",
        name: "Main",
        clips: [
          { id: "img", type: "image", assetId: ids.still, startMs: 0, durationMs: 1600, motion: "zoom_in" },
          { id: "A", type: "video", assetId: ids.a, startMs: 2000, inMs: 0, outMs: 1000, transitionIn: { type: "fade", durationMs: 280 } },
          { id: "B", type: "video", assetId: ids.b, startMs: 3000, inMs: 200, outMs: 1800, transitionIn: { type: "wipeleft", durationMs: 400 } },
          {
            id: "C",
            type: "video",
            assetId: ids.c,
            startMs: 4600,
            inMs: 0,
            outMs: 2000,
            speed: 2,
            transitionIn: { type: "dissolve", durationMs: 320 },
            color: { saturation: 1.3, lut: "teal_orange" },
          },
        ],
      },
      { id: "v2", type: "video", name: "Overlay", clips: [{ id: "Cov", type: "video", assetId: ids.c, startMs: 800, inMs: 0, outMs: 400 }] },
    ],
  });
}

describe("renderTimeline (FFmpeg end to end)", () => {
  it("renders 3 clips with a dissolve, music ducked under dialogue, subtitles, a title and sidecars", async () => {
    const progress: number[] = [];
    const out = await editor.renderTimeline({
      userId: OWNER,
      timeline: filmTimeline(),
      settings: tlSchema.renderSettingsSchema.parse({ resolution: "480p", burnSubtitles: true, loudnessTarget: -16 }),
      title: "The Signal — Episode 1",
      onProgress: (p) => progress.push(p),
    });
    expect(out.durationMs).toBe(6000);
    expect(progress.length).toBeGreaterThan(3);
    expect(progress[progress.length - 1]).toBe(1);
    expect(progress.every((p, i) => i === 0 || p >= progress[i - 1]!)).toBe(true);

    const video = await assets.getAsset(out.outputAssetId);
    expect(video).toMatchObject({ kind: "video", mime: "video/mp4", source: "render", userId: OWNER, width: 854, height: 480 });
    const file = await localPath(out.outputAssetId);
    const info = probe(file, true);
    const v = info.streams.find((s) => s.codec_type === "video")!;
    const a = info.streams.find((s) => s.codec_type === "audio")!;
    expect(v).toMatchObject({ codec_name: "h264", profile: "High", width: 854, height: 480 });
    expect(Number(v.nb_read_frames)).toBe(144);
    expect(a).toMatchObject({ codec_name: "aac", sample_rate: "48000" });
    expect(Number(info.format.duration)).toBeCloseTo(6, 1);
    const { probeFile } = await import("@/server/media");
    const probed = await probeFile(file);
    expect(probed).toMatchObject({ kind: "video", hasVideo: true, hasAudio: true, width: 854, height: 480, codec: "h264" });
    expect(Math.abs((probed.durationMs ?? 0) - 6000)).toBeLessThan(60);

    // Music (220 Hz) ducks while the dialogue line (1 kHz, 2.5–4.0 s) plays.
    const lowBand = "lowpass=f=400,lowpass=f=400,lowpass=f=400";
    const outside = meanVolume(file, 0.6, 1.3, lowBand);
    const inside = meanVolume(file, 2.9, 1.0, lowBand);
    expect(outside - inside).toBeGreaterThan(5);
    expect(Math.abs(integratedLoudness(file) - -16)).toBeLessThan(1.5);

    // Sidecars: VTT is the primary subtitle asset, SRT is linked through metadata.
    expect(out.subtitleAssetId).toBeTruthy();
    const vtt = await assets.getAsset(out.subtitleAssetId!);
    expect(vtt).toMatchObject({ kind: "subtitle", mime: "text/vtt", source: "render" });
    const vttText = (await storageMod.storage().getBuffer(vtt!.storageKey)).toString("utf8");
    expect(vttText).toContain("WEBVTT");
    expect(vttText).toContain("00:00:02.500 --> 00:00:04.000\n<v MAYA>Where were you?</v>");
    const srtId = (video!.metadata.subtitles as { srtAssetId: string }).srtAssetId;
    const srt = await assets.getAsset(srtId);
    expect(srt).toMatchObject({ kind: "subtitle", mime: "application/x-subrip" });
    const srtText = (await storageMod.storage().getBuffer(srt!.storageKey)).toString("utf8");
    expect(srtText).toContain("2\n00:00:04,200 --> 00:00:05,800\nOut by the signal tower.");
    results.episode1 = out.outputAssetId;
  });

  it("stages long timelines in chunks (lead-ins, gaps, stills, overlays) frame-exactly", async () => {
    const out = await renderMod.renderTimelineInternal(
      {
        userId: OWNER,
        timeline: chunkedTimeline(),
        settings: tlSchema.renderSettingsSchema.parse({ preview: true, sidecarSubtitles: true }),
        title: "Chunked",
      },
      { maxPartsPerChunk: 2, maxAudioItemsPerChunk: 1 },
    );
    expect(out.durationMs).toBe(5600);
    expect(out.subtitleAssetId).toBeNull();
    const info = probe(await localPath(out.outputAssetId), true);
    const v = info.streams.find((s) => s.codec_type === "video")!;
    expect(v).toMatchObject({ width: 854, height: 480 });
    expect(Number(v.nb_read_frames)).toBe(140);
    expect(info.streams.some((s) => s.codec_type === "audio")).toBe(true);
    expect(Number(info.format.duration)).toBeCloseTo(5.6, 1);
  });

  it("renders an audio-only timeline over the background with a title", async () => {
    const timeline = tlSchema.timelineSchema.parse({
      width: 1280,
      height: 720,
      fps: 30,
      background: "#202840",
      tracks: [
        { id: "a", type: "audio", name: "VO", clips: [{ id: "L", type: "audio", assetId: ids.line, startMs: 250, outMs: 1500, role: "voiceover" }] },
        { id: "t", type: "text", name: "Card", clips: [{ id: "T", type: "text", startMs: 0, endMs: 2000, text: "Chapter One", style: "chapter" }] },
      ],
    });
    const out = await editor.renderTimeline({ userId: OWNER, timeline, settings: tlSchema.renderSettingsSchema.parse({ preview: true }) });
    expect(out.durationMs).toBe(2000);
    const info = probe(await localPath(out.outputAssetId), true);
    expect(Number(info.streams.find((s) => s.codec_type === "video")!.nb_read_frames)).toBe(60);
    expect(info.streams.some((s) => s.codec_type === "audio")).toBe(true);
  });

  it("survives trims past the end of the media (held frame, silent audio)", async () => {
    const timeline = tlSchema.timelineSchema.parse({
      width: 640,
      height: 360,
      fps: 24,
      tracks: [
        // longaudio.mp4: 2 s of video in a 3 s container; the clip claims 2.8 s of it.
        { id: "v1", type: "video", name: "V1", clips: [{ id: "X", type: "video", assetId: ids.longaudio, startMs: 0, inMs: 0, outMs: 2800 }] },
        // The overlay splits X, so its last piece starts at source 2.4 s: past the video stream.
        { id: "v2", type: "video", name: "V2", clips: [{ id: "O", type: "video", assetId: ids.a, startMs: 1000, inMs: 0, outMs: 1400 }] },
        { id: "a", type: "audio", name: "A", clips: [{ id: "late", type: "audio", assetId: ids.line, startMs: 0, inMs: 5000, outMs: 6000 }] },
      ],
    });
    const out = await editor.renderTimeline({ userId: OWNER, timeline, settings: tlSchema.renderSettingsSchema.parse({ preview: true }) });
    const info = probe(await localPath(out.outputAssetId), true);
    expect(Number(info.streams.find((s) => s.codec_type === "video")!.nb_read_frames)).toBe(68);
    expect(info.streams.some((s) => s.codec_type === "audio")).toBe(true);
  });

  it("refuses media the user can't access", async () => {
    const timeline = tlSchema.timelineSchema.parse({
      width: 320,
      height: 180,
      tracks: [{ id: "v", type: "video", name: "V", clips: [{ id: "x", type: "video", assetId: ids.private, startMs: 0, outMs: 500 }] }],
    });
    await expect(
      editor.renderTimeline({ userId: OWNER, timeline, settings: tlSchema.renderSettingsSchema.parse({ preview: true }) }),
    ).rejects.toBeInstanceOf(editor.RenderInputError);
  });
});

describe("timelines + render job", () => {
  it("creates and updates timelines with optimistic concurrency", async () => {
    const { HttpError } = await import("@/server/http");
    const row = await editor.createTimeline(OWNER, filmTimeline(), { name: "Cut 1" });
    expect(row).toMatchObject({ version: 1, name: "Cut 1", userId: OWNER });
    const v2 = await editor.updateTimeline(row.id, OWNER, chunkedTimeline(), 1);
    expect(v2.version).toBe(2);
    const stale = await editor.updateTimeline(row.id, OWNER, filmTimeline(), 1).catch((e: unknown) => e);
    expect(stale).toBeInstanceOf(HttpError);
    expect(stale).toMatchObject({ status: 409, code: "version_conflict", details: { currentVersion: 2 } });
    await expect(editor.updateTimeline(row.id, OTHER, filmTimeline(), 2)).rejects.toMatchObject({ status: 404 });

    const foreign = tlSchema.timelineSchema.parse({
      width: 320,
      height: 180,
      tracks: [{ id: "v", type: "video", name: "V", clips: [{ id: "x", type: "video", assetId: ids.private, startMs: 0, outMs: 500 }] }],
    });
    await expect(editor.createTimeline(OWNER, foreign)).rejects.toMatchObject({ status: 403 });
    const endless = tlSchema.timelineSchema.parse({
      width: 320,
      height: 180,
      tracks: [{ id: "s", type: "subtitle", name: "S", clips: [{ id: "x", type: "subtitle", startMs: 0, endMs: 5 * 3600_000, text: "…" }] }],
    });
    await expect(editor.createTimeline(OWNER, endless)).rejects.toMatchObject({ status: 400 });

    const dto = await editor.toTimelineDTO(v2);
    expect(Object.keys(dto.assets).sort()).toEqual([ids.a, ids.b, ids.c, ids.still].sort());
    expect(dto.assets[ids.a]!.url).toContain("/api/files/");
  });

  it("runs render.timeline through the job handler and updates the renders row", async () => {
    const { and, eq } = await import("drizzle-orm");
    await import("@/server/jobs/handlers/render");
    const { getJobDefinition } = await import("@/server/jobs/registry");
    const timeline = await editor.createTimeline(OWNER, chunkedTimeline(), { name: "Job test" });
    const render = await editor.enqueueRender(OWNER, timeline.id, { preview: true });
    expect(render).toMatchObject({ status: "queued", timelineVersion: 1 });
    const [job] = await dbm.db
      .select()
      .from(schema.jobs)
      .where(and(eq(schema.jobs.refType, "render"), eq(schema.jobs.refId, render.id)));
    expect(job).toMatchObject({ type: "render.timeline", status: "queued" });

    const def = getJobDefinition("render.timeline")!;
    expect(def.heavy).toBe(true);
    const ctx = {
      job: job!,
      payload: job!.payload,
      state: {},
      workerId: "test",
      signal: new AbortController().signal,
      setProgress: async () => {},
      saveState: async () => {},
      enqueueChild: async () => {
        throw new Error("not used");
      },
      log: () => {},
    };
    const outcome = await def.handler(ctx);
    expect(outcome.status).toBe("done");
    const done = await editor.getRenderForUser(render.id, OWNER);
    expect(done).toMatchObject({ status: "succeeded", progress: 1 });
    expect(done.outputAssetId).toBeTruthy();
    const dto = await editor.toRenderDTO(done);
    expect(dto.output?.mime).toBe("video/mp4");
    expect(dto.completedAt).not.toBeNull();
  });
});

describe("live channel (HLS EVENT playlist)", () => {
  const PROD = "prd_wp5stream00001";
  const EP1 = "epi_wp5stream00001";
  const EP2 = "epi_wp5stream00002";

  beforeAll(async () => {
    const { productionSettingsSchema } = await import("@/lib/director/schema");
    await dbm.db.insert(schema.productions).values({
      id: PROD,
      userId: OWNER,
      prompt: "A signal from the tower",
      settings: productionSettingsSchema.parse({}),
    });
    await dbm.db.insert(schema.episodes).values([
      { id: EP1, productionId: PROD, userId: OWNER, index: 1 },
      { id: EP2, productionId: PROD, userId: OWNER, index: 2 },
    ]);
  });

  async function playlist(): Promise<string> {
    return (await storageMod.storage().getBuffer(`streams/${PROD}/index.m3u8`)).toString("utf8");
  }

  it("appends episodes with discontinuities and a monotonic sequence, ENDLIST only at the end", async () => {
    const { eq } = await import("drizzle-orm");
    const H = await import("@/server/editor/hls");
    const first = await editor.publishToStream({ productionId: PROD, episodeId: EP1, videoAssetId: results.episode1!, title: "Episode 1" });
    expect(first).toEqual({ firstSegment: 0, segmentCount: 1 });
    const second = await editor.publishToStream({ productionId: PROD, episodeId: EP2, videoAssetId: ids.ep2!, title: "Episode 2" });
    expect(second).toEqual({ firstSegment: 1, segmentCount: 3 });

    const text = await playlist();
    const parsed = H.parseMediaPlaylist(text);
    expect(parsed).toMatchObject({ playlistType: "EVENT", mediaSequence: 0, targetDuration: 6, ended: false });
    expect(text.match(/#EXT-X-DISCONTINUITY/g)).toHaveLength(1);
    expect(parsed.segments.map((s) => s.uri)).toEqual(["seg_000000.ts", "seg_000001.ts", "seg_000002.ts", "seg_000003.ts"]);
    expect(parsed.segments.map((s) => s.discontinuity)).toEqual([false, true, false, false]);
    for (const s of parsed.segments) expect(Math.round(s.duration)).toBeLessThanOrEqual(6);
    const pdts = parsed.segments.map((s) => s.programDateTime).filter((x): x is string => !!x).map((x) => Date.parse(x));
    expect(pdts).toHaveLength(2);
    // Contiguous program time: episode 2 starts where episode 1's segments end (~6 s).
    expect(pdts[1]! - pdts[0]!).toBe(Math.round(parsed.segments[0]!.duration * 1000));
    expect(Math.abs(parsed.segments[0]!.duration - 6)).toBeLessThan(0.05);
    expect(parsed.segments[1]!.title).toBe("Episode 2");

    // Episode 2 (1280x720@30) was normalized to the channel format set by episode 1.
    const seg = probe(path.join(DATA_DIR, "storage", "streams", PROD, "seg_000002.ts"));
    expect(seg.streams.find((s) => s.codec_type === "video")).toMatchObject({ width: 854, height: 480 });
    expect(seg.streams.some((s) => s.codec_type === "audio")).toBe(true);

    // Re-publishing the same render is idempotent.
    expect(await editor.publishToStream({ productionId: PROD, episodeId: EP1, videoAssetId: results.episode1! })).toEqual(first);
    expect(await playlist()).toBe(text);

    const [ep2Row] = await dbm.db.select().from(schema.episodes).where(eq(schema.episodes.id, EP2));
    expect(ep2Row).toMatchObject({ hlsFirstSegment: 1, hlsSegmentCount: 3 });
    const [prod] = await dbm.db.select().from(schema.productions).where(eq(schema.productions.id, PROD));
    expect(prod!.streamStatus).toBe("live");
    expect((await editor.getStreamState(PROD)).episodes).toHaveLength(2);
  });

  it("ends the stream with ENDLIST, then plays back as one programme and refuses appends", async () => {
    const { eq } = await import("drizzle-orm");
    await editor.endStream(PROD);
    await editor.endStream(PROD); // idempotent
    const text = await playlist();
    expect(text.trimEnd().endsWith("#EXT-X-ENDLIST")).toBe(true);
    expect(text.match(/#EXT-X-ENDLIST/g)).toHaveLength(1);
    const local = path.join(DATA_DIR, "storage", "streams", PROD, "index.m3u8");
    expect(Number(probe(local).format.duration)).toBeCloseTo(20, 0);
    const [prod] = await dbm.db.select().from(schema.productions).where(eq(schema.productions.id, PROD));
    expect(prod!.streamStatus).toBe("ended");
    await expect(
      editor.publishToStream({ productionId: PROD, episodeId: "epi_more", videoAssetId: ids.ep2! }),
    ).rejects.toMatchObject({ status: 409, code: "stream_ended" });
  });

  it("serves the playlist and segments through the stream route with access control", async () => {
    const { eq } = await import("drizzle-orm");
    (globalThis as { __everreelBoot?: Promise<void> }).__everreelBoot = Promise.resolve();
    const { GET } = await import("@/app/api/stream/[productionId]/[...file]/route");
    const call = (file: string, headers: Record<string, string> = {}) =>
      GET(new Request(`http://localhost:3000/api/stream/${PROD}/${file}`, { headers }), {
        params: Promise.resolve({ productionId: PROD, file: [file] }),
      });

    expect((await call("index.m3u8")).status).toBe(401); // private production, anonymous viewer
    await dbm.db.update(schema.productions).set({ isPublic: true }).where(eq(schema.productions.id, PROD));

    const res = await call("index.m3u8");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/vnd.apple.mpegurl");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(await res.text()).toContain("#EXT-X-PLAYLIST-TYPE:EVENT");
    const etag = res.headers.get("etag")!;
    expect((await call("index.m3u8", { "if-none-match": etag })).status).toBe(304);

    const segment = await call("seg_000001.ts");
    expect(segment.status).toBe(200);
    expect(segment.headers.get("content-type")).toBe("video/mp2t");
    expect(segment.headers.get("cache-control")).toContain("immutable");
    const bytes = new Uint8Array(await segment.arrayBuffer());
    expect(bytes[0]).toBe(0x47); // MPEG-TS sync byte
    const partial = await call("seg_000001.ts", { range: "bytes=0-187" });
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe(`bytes 0-187/${bytes.length}`);
    expect((await partial.arrayBuffer()).byteLength).toBe(188);

    expect((await call("stream.json")).status).toBe(404);
    expect((await call("seg_999999.ts")).status).toBe(404);
  });
});

describe("REST routes (/api/v1/timelines, /api/v1/renders)", () => {
  it("creates, reads, updates (409 on stale version) and renders a timeline over the API", async () => {
    (globalThis as { __everreelBoot?: Promise<void> }).__everreelBoot = Promise.resolve();
    const { createApiKey } = await import("@/server/apikeys");
    const owner = await createApiKey(OWNER, "wp5 test");
    const other = await createApiKey(OTHER, "wp5 other");
    const list = await import("@/app/api/v1/timelines/route");
    const one = await import("@/app/api/v1/timelines/[id]/route");
    const renderRoute = await import("@/app/api/v1/timelines/[id]/render/route");
    const renders = await import("@/app/api/v1/renders/route");
    const renderOne = await import("@/app/api/v1/renders/[id]/route");
    const auth = (key: string) => ({ authorization: `Bearer ${key}`, "content-type": "application/json" });
    const none = { params: Promise.resolve({}) };
    const byId = (id: string) => ({ params: Promise.resolve({ id }) });

    const created = await list.POST(
      new Request("http://localhost:3000/api/v1/timelines", {
        method: "POST",
        headers: auth(owner.key),
        body: JSON.stringify({ name: "API cut", data: filmTimeline() }),
      }),
      none,
    );
    expect(created.status).toBe(201);
    const dto = (await created.json()) as { id: string; version: number; assets: Record<string, { url: string }> };
    expect(dto.version).toBe(1);
    expect(dto.assets[ids.music!]?.url).toBeTruthy();

    const listed = await list.GET(new Request("http://localhost:3000/api/v1/timelines?limit=5", { headers: auth(owner.key) }), none);
    expect(((await listed.json()) as unknown[]).length).toBeGreaterThan(0);

    const got = await one.GET(new Request(`http://localhost:3000/api/v1/timelines/${dto.id}`, { headers: auth(owner.key) }), byId(dto.id));
    expect(got.status).toBe(200);
    const foreign = await one.GET(new Request(`http://localhost:3000/api/v1/timelines/${dto.id}`, { headers: auth(other.key) }), byId(dto.id));
    expect(foreign.status).toBe(404);

    const put = (version: number) =>
      one.PUT(
        new Request(`http://localhost:3000/api/v1/timelines/${dto.id}`, {
          method: "PUT",
          headers: auth(owner.key),
          body: JSON.stringify({ data: filmTimeline(), version }),
        }),
        byId(dto.id),
      );
    expect((await put(1)).status).toBe(200);
    const conflict = await put(1);
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { error: { code: string } }).error.code).toBe("version_conflict");

    const queued = await renderRoute.POST(
      new Request(`http://localhost:3000/api/v1/timelines/${dto.id}/render`, { method: "POST", headers: auth(owner.key) }),
      byId(dto.id),
    );
    expect(queued.status).toBe(201);
    const renderDto = (await queued.json()) as { id: string; status: string; settings: { resolution: string } };
    expect(renderDto).toMatchObject({ status: "queued", settings: { resolution: "1080p" } });

    const bad = await renderRoute.POST(
      new Request(`http://localhost:3000/api/v1/timelines/${dto.id}/render`, {
        method: "POST",
        headers: auth(owner.key),
        body: JSON.stringify({ resolution: "8k" }),
      }),
      byId(dto.id),
    );
    expect(bad.status).toBe(400);

    const rl = await renders.GET(new Request(`http://localhost:3000/api/v1/renders?timelineId=${dto.id}`, { headers: auth(owner.key) }), none);
    expect(((await rl.json()) as Array<{ id: string }>).map((r) => r.id)).toEqual([renderDto.id]);
    const r1 = await renderOne.GET(new Request(`http://localhost:3000/api/v1/renders/${renderDto.id}`, { headers: auth(owner.key) }), byId(renderDto.id));
    expect(r1.status).toBe(200);
    const unauth = await renderOne.GET(new Request(`http://localhost:3000/api/v1/renders/${renderDto.id}`), byId(renderDto.id));
    expect(unauth.status).toBe(401);
  });
});
