/**
 * WP1: the offline mock provider renders real, valid media for image / video / audio /
 * text tasks (verified with ffprobe / sharp), plus the media QA helpers.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelDef } from "@/lib/models/types";
import type { ProviderContext, ProviderOutput, ProviderRequest, ResolvedInput } from "@/server/providers/types";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "wp1-mock-"));
process.env.DATA_DIR = dataDir;
process.env.WORKER_MODE = "off";

type Media = typeof import("@/server/media");
type MockModule = typeof import("@/server/providers/mock");
let media: Media;
let mock: MockModule["mockAdapter"];
let sharp: typeof import("sharp").default;

const model: ModelDef = {
  id: "test-model",
  name: "Test Model",
  vendor: "Test",
  family: "test",
  modality: "video",
  kinds: [],
  description: "",
  tags: [],
  capabilities: {},
  pricing: { unit: "request", credits: 1 },
  routes: [],
  quality: 3,
  speed: 3,
  defaults: { aspectRatio: "16:9", resolution: "720p", durationSec: 4 },
};

const ctx: ProviderContext = {
  userId: "usr_test",
  generationId: "gen_test",
  credentials: {},
  signal: new AbortController().signal,
  appUrlIsPublic: false,
  webhookUrl: "",
  readInput: async (i) => fs.promises.readFile(i.localPath),
  dataUri: async () => "",
  log: () => {},
};

const keep = path.join(dataDir, "kept");
fs.mkdirSync(keep, { recursive: true });
let counter = 0;

/** submit + poll until completed; copies outputs aside (scratch dirs may be swept). */
async function run(req: Partial<ProviderRequest>): Promise<ProviderOutput[]> {
  const full = { kind: "text-to-image", model, route: { provider: "mock", endpoint: model.id }, params: {}, prompt: "", inputs: [], ...req } as ProviderRequest;
  const submitted = await mock.submit(full, ctx);
  expect(submitted.type).toBe("pending");
  if (submitted.type !== "pending") throw new Error("expected pending");
  let polled = await mock.poll(full, submitted.externalId, submitted.state ?? {}, ctx);
  let polls = 1;
  while (polled.type === "pending") {
    await new Promise((r) => setTimeout(r, Math.min(500, polled.type === "pending" ? (polled.pollAfterMs ?? 200) : 200)));
    polled = await mock.poll(full, submitted.externalId, submitted.state ?? {}, ctx);
    polls++;
  }
  expect(polls).toBeGreaterThan(1); // the async (pending -> completed) path was exercised
  if (polled.type !== "completed") throw new Error(`mock failed: ${JSON.stringify(polled)}`);
  return polled.outputs.map((o) => {
    if (!o.localPath) return o;
    const copy = path.join(keep, `${counter++}${path.extname(o.localPath)}`);
    fs.copyFileSync(o.localPath, copy);
    return { ...o, localPath: copy };
  });
}

const input = (role: ResolvedInput["role"], kind: ResolvedInput["kind"], localPath: string, mime: string): ResolvedInput => ({
  role,
  assetId: `ast_${role}`,
  kind,
  mime,
  localPath,
  appUrl: "",
});

let still: string;
let still2: string;
let clip: string;
let speech: string;

beforeAll(async () => {
  const { boot } = await import("@/server/boot");
  await boot({ startWorker: false });
  media = await import("@/server/media");
  mock = (await import("@/server/providers/mock")).mockAdapter;
  sharp = (await import("sharp")).default;
});

afterAll(async () => {
  const { closeDb } = await import("@/server/db");
  await closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe("mock provider: images", () => {
  it("text-to-image honours aspect ratio, resolution and numOutputs", async () => {
    const outputs = await run({ kind: "text-to-image", prompt: "A lighthouse on a cliff at sunset", aspectRatio: "16:9", resolution: "1k", params: { numOutputs: 2 } });
    expect(outputs).toHaveLength(2);
    for (const o of outputs) {
      expect(o.kind).toBe("image");
      const meta = await sharp(o.localPath!).metadata();
      expect(meta.width).toBe(1024);
      expect(meta.height).toBe(576);
      expect(meta.format).toBe("jpeg");
    }
    // Different seeds per output => different pixels.
    const [a, b] = outputs.map((o) => fs.readFileSync(o.localPath!));
    expect(a!.equals(b!)).toBe(false);
    still = outputs[0]!.localPath!;
    const portrait = await run({ kind: "text-to-image", prompt: "Portrait of a knight in a snowy forest", aspectRatio: "9:16", resolution: "1k" });
    const pm = await sharp(portrait[0]!.localPath!).metadata();
    expect(pm.width).toBe(576);
    expect(pm.height).toBe(1024);
    still2 = portrait[0]!.localPath!;
  });

  it("image-edit with references, upscale and background removal", async () => {
    const edited = await run({ kind: "image-edit", prompt: "the knight walks into a neon city", inputs: [input("reference", "image", still2, "image/jpeg"), input("reference", "image", still, "image/jpeg")] });
    const em = await sharp(edited[0]!.localPath!).metadata();
    expect(em.width).toBe(1024);
    expect(em.height).toBe(576);

    const up = await run({ kind: "upscale-image", inputs: [input("source_image", "image", still, "image/jpeg")], params: { scale: 2 } });
    const um = await sharp(up[0]!.localPath!).metadata();
    expect([um.width, um.height]).toEqual([2048, 1152]);

    const cut = await run({ kind: "remove-background", inputs: [input("source_image", "image", still, "image/jpeg")] });
    expect(cut[0]!.mime).toBe("image/png");
    const cm = await sharp(cut[0]!.localPath!).metadata();
    expect(cm.hasAlpha).toBe(true);
    const stats = await sharp(cut[0]!.localPath!).stats();
    expect(stats.isOpaque).toBe(false);
  });

  it("rejects image tasks without the required inputs", async () => {
    const full = { kind: "relight", model, route: { provider: "mock", endpoint: model.id }, params: {}, prompt: "", inputs: [] } as ProviderRequest;
    await expect(mock.submit(full, ctx)).rejects.toThrow(/needs a source image/);
  });
});

describe("mock provider: video", () => {
  it("text-to-video: exact duration, dimensions, H.264/yuv420p + AAC", async () => {
    const [o] = await run({ kind: "text-to-video", prompt: "A detective walks through rainy neon streets", aspectRatio: "16:9", resolution: "720p", durationSec: 5, params: { cameraMotionId: "dolly_in", audio: true } });
    expect(o!.mime).toBe("video/mp4");
    const p = await media.probeFile(o!.localPath!);
    expect(p.kind).toBe("video");
    expect(p.codec).toBe("h264");
    expect([p.width, p.height]).toEqual([1280, 720]);
    expect(Math.abs((p.durationMs ?? 0) - 5000)).toBeLessThanOrEqual(60);
    expect(p.hasAudio).toBe(true);
    expect(p.fps).toBeCloseTo(24, 0);
    clip = o!.localPath!;
  });

  it("frames-to-video and image-to-video respect the start frame aspect", async () => {
    const [o] = await run({ kind: "frames-to-video", prompt: "from day to night", inputs: [input("start_frame", "image", still2, "image/jpeg"), input("end_frame", "image", still2, "image/jpeg")], durationSec: 3 });
    const p = await media.probeFile(o!.localPath!);
    expect([p.width, p.height]).toEqual([720, 1280]);
    expect(Math.abs((p.durationMs ?? 0) - 3000)).toBeLessThanOrEqual(60);
  });

  it("extend-video appends a continuation to the source", async () => {
    const [o] = await run({ kind: "extend-video", prompt: "keep walking", inputs: [input("source_video", "video", clip, "video/mp4")], durationSec: 3 });
    const p = await media.probeFile(o!.localPath!);
    expect(Math.abs((p.durationMs ?? 0) - 8000)).toBeLessThanOrEqual(120);
    expect([p.width, p.height]).toEqual([1280, 720]);
  });

  it("text-to-speech returns word timings and lipsync follows the audio length", async () => {
    const text = "Hello there. This is the mock voice speaking for a lip sync test.";
    const outputs = await run({ kind: "text-to-speech", params: { text, voiceId: "narrator-male" } });
    const audio = outputs.find((o) => o.kind === "audio")!;
    const json = outputs.find((o) => o.kind === "json")!.json as { words: Array<{ text: string; startMs: number; endMs: number }> };
    expect(json.words.map((w) => w.text).join(" ")).toBe(text);
    for (let i = 1; i < json.words.length; i++) expect(json.words[i]!.startMs).toBeGreaterThanOrEqual(json.words[i - 1]!.endMs);
    const ap = await media.probeFile(audio.localPath!);
    expect(ap.kind).toBe("audio");
    // ~14 chars/s
    expect((ap.durationMs ?? 0) / 1000).toBeGreaterThan(text.length / 20);
    expect((ap.durationMs ?? 0) / 1000).toBeLessThan(text.length / 8);
    expect(json.words[json.words.length - 1]!.endMs).toBeLessThanOrEqual((ap.durationMs ?? 0) + 50);
    speech = audio.localPath!;

    const [lip] = await run({ kind: "lipsync", inputs: [input("source_video", "video", clip, "video/mp4"), input("source_audio", "audio", speech, "audio/mpeg")] });
    const lp = await media.probeFile(lip!.localPath!);
    expect(lp.hasAudio).toBe(true);
    expect(Math.abs((lp.durationMs ?? 0) - (ap.durationMs ?? 0))).toBeLessThanOrEqual(150);
  });
});

describe("mock provider: audio + text", () => {
  it("music, sound effects and video-to-audio have the requested durations", async () => {
    const [music] = await run({ kind: "music", prompt: "uplifting synthwave", durationSec: 8 });
    const mp = await media.probeFile(music!.localPath!);
    expect(mp.kind).toBe("audio");
    expect(Math.abs((mp.durationMs ?? 0) - 8000)).toBeLessThanOrEqual(150);

    const [sfx] = await run({ kind: "sound-effect", prompt: "a distant explosion", durationSec: 2 });
    const sp = await media.probeFile(sfx!.localPath!);
    expect(Math.abs((sp.durationMs ?? 0) - 2000)).toBeLessThanOrEqual(150);

    const [v2a] = await run({ kind: "video-to-audio", prompt: "rain", inputs: [input("source_video", "video", clip, "video/mp4")] });
    const vp = await media.probeFile(v2a!.localPath!);
    expect(vp.kind).toBe("audio");
    expect(Math.abs((vp.durationMs ?? 0) - 5000)).toBeLessThanOrEqual(150);
  });

  it("speech-to-text echoes the known text with timings", async () => {
    const outputs = await run({ kind: "speech-to-text", inputs: [input("source_audio", "audio", speech, "audio/mpeg")], params: { text: "Known transcript here." } });
    expect(outputs.find((o) => o.kind === "text")!.text).toBe("Known transcript here.");
    const json = outputs.find((o) => o.kind === "json")!.json as { words: unknown[] };
    expect(json.words).toHaveLength(3);
  });
});

describe("media helpers", () => {
  it("sampleFrames + contactSheet produce JPEGs", async () => {
    const frames = await media.sampleFrames(clip, 4, 320);
    expect(frames).toHaveLength(4);
    for (const f of frames) {
      const m = await sharp(f).metadata();
      expect(m.format).toBe("jpeg");
      expect(m.width).toBe(320);
    }
    const sheet = await media.contactSheet([clip, clip], { framesPerClip: 3, width: 960, labels: ["Shot A", "Shot B"] });
    const sm = await sharp(sheet).metadata();
    expect(sm.format).toBe("jpeg");
    expect(sm.width).toBe(960);
    expect(sm.height).toBeGreaterThan(300);
  });

  it("detectVideoDefects finds black runs, freezes and hard cuts", async () => {
    const clean = await media.detectVideoDefects(clip);
    expect(clean.durationMs).toBeGreaterThan(4900);
    expect(clean.sceneCuts).toBe(0);
    expect(clean.blackRatio).toBe(0);

    const bad = path.join(dataDir, "defects.mp4");
    await media.runFfmpeg([
      "-f", "lavfi", "-i", "color=c=black:s=320x240:d=1:r=24",
      "-f", "lavfi", "-i", "testsrc2=s=320x240:d=2:r=24",
      "-f", "lavfi", "-i", "color=c=red:s=320x240:d=1.5:r=24",
      "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]",
      "-map", "[v]", "-c:v", "libx264", "-preset", "ultrafast", bad,
    ]);
    const d = await media.detectVideoDefects(bad);
    expect(d.blackRatio).toBeGreaterThan(0.15);
    expect(d.frozenRatio).toBeGreaterThan(0.3);
    expect(d.sceneCuts).toBeGreaterThanOrEqual(2);
    expect(d.issues.some((i) => i.includes("black"))).toBe(true);
    expect(d.issues.some((i) => i.includes("hard cut"))).toBe(true);
  });
});
