import "server-only";
/**
 * Offline mock provider (id "mock"). Serves every TaskKind with real media rendered
 * locally (sharp + FFmpeg) so the whole product works end-to-end without API keys.
 *
 * Async contract like a real provider: submit() renders into a scratch dir and returns
 * `pending`; poll() reports `completed` ~1–2 s later with the produced files (the state
 * carries their paths). If a different machine picks up the poll, the outputs are
 * re-rendered there deterministically.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { getAsset } from "@/server/assets";
import { probeFile } from "@/server/media";
import type { AspectRatio, InputRole } from "@/lib/types/generation";
import { registerProvider } from "../registry";
import {
  ProviderError,
  type PollResult,
  type ProviderAdapter,
  type ProviderContext,
  type ProviderOutput,
  type ProviderRequest,
  type ResolvedInput,
  type SubmitResult,
} from "../types";
import { cardText, renderStill } from "./art";
import { planWordTimings, renderAmbience, renderMusic, renderSfx, synthesizeSpeech, type WordTiming } from "./audio";
import {
  editDims,
  editImage,
  faceSwapImage,
  imageSize,
  inpaintImage,
  outpaintImage,
  relightImage,
  removeBackground,
  tryOnImage,
  upscaleImage,
  type EncodedImage,
} from "./image-ops";
import { motionFor } from "./motion";
import { clamp, fileExists, fitEven, hashString, imageDims, mockTempRoot, nearestAspect, sweepMockTemp, videoDims } from "./util";
import {
  animateStill,
  extendVideo,
  faceSwapVideo,
  lipsyncVideo,
  motionTransferVideo,
  restyleVideo,
  upscaleVideo,
  type Overlay,
} from "./video";

const MAX_GEN_VIDEO_SEC = 60;
const MAX_AUDIO_DRIVEN_SEC = 300;

interface RenderCtx {
  req: ProviderRequest;
  dir: string;
  seed: number;
  signal: AbortSignal;
  log: (message: string, data?: unknown) => void;
}

function fail(message: string): never {
  throw new ProviderError(message, false, 400);
}

function inputsOf(req: ProviderRequest, kind: ResolvedInput["kind"], roles?: InputRole[]): ResolvedInput[] {
  const list = req.inputs.filter((i) => i.kind === kind);
  if (!roles) return list;
  return roles.flatMap((r) => list.filter((i) => i.role === r));
}

function firstInput(req: ProviderRequest, kind: ResolvedInput["kind"], roles: InputRole[]): ResolvedInput | undefined {
  return inputsOf(req, kind, roles)[0];
}

function slateFor(req: ProviderRequest): string {
  return `Mock render · ${req.model.name}`;
}

function overlayFor(req: ProviderRequest, text?: string): Overlay {
  return { text: text ?? (req.prompt ? cardText(req.prompt).text : req.model.name), slate: slateFor(req) };
}

function writeImage(ctx: RenderCtx, img: EncodedImage, index: number): Promise<ProviderOutput> {
  const ext = img.mime === "image/png" ? "png" : "jpg";
  const file = path.join(ctx.dir, `out-${index}.${ext}`);
  return fs.writeFile(file, img.data).then(() => ({ kind: "image" as const, localPath: file, mime: img.mime, width: img.width, height: img.height }));
}

function outputCount(req: ProviderRequest, max: number): number {
  return clamp(Math.round(req.params.numOutputs ?? req.model.defaults?.numOutputs ?? 1), 1, max);
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

async function renderImages(ctx: RenderCtx): Promise<ProviderOutput[]> {
  const { req } = ctx;
  const label = `Mock · ${req.model.name}`;
  const n = outputCount(req, 8);
  const outputs: ProviderOutput[] = [];
  const source = firstInput(req, "image", ["source_image", "start_frame"]);
  const anyImage = source ?? inputsOf(req, "image")[0];

  for (let i = 0; i < n; i++) {
    const seed = ctx.seed + i * 7919;
    let img: EncodedImage;
    switch (req.kind) {
      case "text-to-image": {
        const aspect: AspectRatio = req.aspectRatio ?? "1:1";
        const { width, height } = imageDims(aspect, req.resolution);
        const data = await renderStill({
          width,
          height,
          prompt: req.prompt || "Untitled",
          seed,
          caption: { slate: slateFor(req), slateRight: `${width}×${height} · seed ${seed % 100000}` },
        });
        img = { data, mime: "image/jpeg", width, height };
        break;
      }
      case "image-to-image":
      case "image-edit": {
        const references = inputsOf(req, "image", ["reference", "style", "face", "garment"]).map((r) => r.localPath);
        if (!source && !references.length) fail(`${req.kind} needs at least one image input`);
        const fallback = imageDims(req.aspectRatio ?? "16:9", req.resolution);
        const dims = await editDims(source?.localPath ?? (references.length === 1 ? null : references[references.length - 1]!), req.aspectRatio, fallback);
        img = await editImage({ prompt: req.prompt, seed, label, source: source?.localPath ?? null, references, ...dims });
        break;
      }
      case "inpaint": {
        if (!anyImage) fail("inpaint needs a source image");
        const mask = firstInput(req, "image", ["mask"]);
        const dims = await editDims(anyImage.localPath, undefined, { width: 1024, height: 1024 });
        img = await inpaintImage({ prompt: req.prompt, seed, label, source: anyImage.localPath, mask: mask?.localPath ?? null, ...dims });
        break;
      }
      case "outpaint": {
        if (!anyImage) fail("outpaint needs a source image");
        img = await outpaintImage({ prompt: req.prompt, seed, label, source: anyImage.localPath, aspect: req.aspectRatio });
        break;
      }
      case "upscale-image": {
        if (!anyImage) fail("upscale-image needs a source image");
        img = await upscaleImage(anyImage.localPath, req.params.scale ?? 2);
        break;
      }
      case "remove-background": {
        if (!anyImage) fail("remove-background needs a source image");
        img = await removeBackground(anyImage.localPath);
        break;
      }
      case "relight": {
        if (!anyImage) fail("relight needs a source image");
        const dims = await editDims(anyImage.localPath, req.aspectRatio, { width: 1024, height: 1024 });
        img = await relightImage({ prompt: req.prompt, seed, label, source: anyImage.localPath, ...dims });
        break;
      }
      case "face-swap-image": {
        const target = firstInput(req, "image", ["source_image", "start_frame", "reference"]);
        const face = firstInput(req, "image", ["face", "reference"]);
        if (!target || !face || target === face) fail("face-swap-image needs a source image and a face image");
        const dims = await editDims(target.localPath, req.aspectRatio, { width: 1024, height: 1024 });
        img = await faceSwapImage({ prompt: req.prompt, seed, label, source: target.localPath, face: face.localPath, ...dims });
        break;
      }
      case "virtual-try-on": {
        const person = firstInput(req, "image", ["source_image", "reference", "start_frame"]);
        const garment = firstInput(req, "image", ["garment", "reference"]);
        if (!person || !garment || person === garment) fail("virtual-try-on needs a person image and a garment image");
        const dims = await editDims(person.localPath, req.aspectRatio, { width: 768, height: 1024 });
        img = await tryOnImage({ prompt: req.prompt, seed, label, source: person.localPath, garment: garment.localPath, ...dims });
        break;
      }
      default:
        fail(`Unsupported image task ${req.kind}`);
    }
    outputs.push(await writeImage(ctx, img, i));
    // Deterministic transforms produce identical variants; render one.
    if (["upscale-image", "remove-background"].includes(req.kind)) break;
  }
  return outputs;
}

// ---------------------------------------------------------------------------
// Video
// ---------------------------------------------------------------------------

async function videoTarget(req: ProviderRequest, still: string | null): Promise<{ width: number; height: number }> {
  let aspect = req.aspectRatio;
  if (!aspect && still) {
    const s = await imageSize(still);
    aspect = nearestAspect(s.width, s.height);
  }
  return videoDims(aspect ?? "16:9", req.resolution ?? "720p");
}

function genDuration(req: ProviderRequest): number {
  return clamp(req.durationSec ?? req.params.durationSec ?? req.model.defaults?.durationSec ?? 5, 1, MAX_GEN_VIDEO_SEC);
}

async function videoFileTarget(file: string, req: ProviderRequest): Promise<{ probe: Awaited<ReturnType<typeof probeFile>>; width: number; height: number }> {
  const probe = await probeFile(file);
  if (!probe.hasVideo || !probe.width || !probe.height) fail("The source video could not be read");
  if (req.aspectRatio || req.resolution) {
    const dims = videoDims(req.aspectRatio ?? nearestAspect(probe.width, probe.height), req.resolution ?? "720p");
    return { probe, ...dims };
  }
  return { probe, ...fitEven(probe.width, probe.height, 1920) };
}

/** Driving speech for lipsync / avatar: supplied audio, the source video's own track, or TTS. */
async function drivingAudio(ctx: RenderCtx, sourceVideo: ResolvedInput | undefined): Promise<{ path: string; durationSec: number; words?: WordTiming[] }> {
  const { req } = ctx;
  const audio = firstInput(ctx.req, "audio", ["source_audio", "reference"]);
  if (audio) {
    const probe = await probeFile(audio.localPath);
    return { path: audio.localPath, durationSec: (probe.durationMs ?? 5000) / 1000 };
  }
  const text = req.params.text?.trim() || "";
  if (!text && sourceVideo) {
    const probe = await probeFile(sourceVideo.localPath);
    if (probe.hasAudio) return { path: sourceVideo.localPath, durationSec: (probe.durationMs ?? 5000) / 1000 };
  }
  const speechPath = path.join(ctx.dir, "speech.mp3");
  const speech = await synthesizeSpeech(text || req.prompt || "Hello there.", { voiceId: req.params.voiceId, seed: ctx.seed, outPath: speechPath, signal: ctx.signal });
  return { path: speechPath, durationSec: speech.durationSec, words: speech.words };
}

async function renderVideo(ctx: RenderCtx, index: number): Promise<ProviderOutput[]> {
  const { req, dir } = ctx;
  const seed = ctx.seed + index * 104729;
  const out = path.join(dir, `out-${index}.mp4`);
  const work = path.join(dir, `work-${index}`);
  await fs.mkdir(work, { recursive: true });
  const motion = motionFor(req.params.cameraMotionId, req.prompt);
  const bed = async (durationSec: number): Promise<string | null> => {
    if (!req.params.audio) return null;
    const p = path.join(work, "bed.m4a");
    await renderAmbience(req.prompt, durationSec, seed, p, ctx.signal);
    return p;
  };
  /** The clip, plus structured data (word timings etc.) as a separate json output. */
  const video = (width: number, height: number, durationSec: number, data?: Record<string, unknown>): ProviderOutput[] => [
    { kind: "video", localPath: out, mime: "video/mp4", width, height, durationSec },
    ...(data ? [{ kind: "json" as const, json: data }] : []),
  ];

  switch (req.kind) {
    case "text-to-video":
    case "image-to-video":
    case "frames-to-video":
    case "reference-to-video": {
      const start = firstInput(req, "image", req.kind === "reference-to-video" ? ["start_frame"] : ["start_frame", "source_image", "reference"]);
      const end = firstInput(req, "image", ["end_frame"]);
      const refs = inputsOf(req, "image", ["reference", "style", "face"]);
      if (req.kind === "image-to-video" && !start) fail("image-to-video needs a start frame");
      if (req.kind === "frames-to-video" && !start) fail("frames-to-video needs a start frame");
      if (req.kind === "reference-to-video" && !refs.length && !start) fail("reference-to-video needs at least one reference image");
      const { width, height } = await videoTarget(req, start?.localPath ?? null);
      const duration = genDuration(req);
      let still = start?.localPath ?? null;
      if (!still) {
        // Generate the opening plate (oversampled; animateStill crops/scales it).
        const plate = path.join(work, "plate.jpg");
        const sw = Math.round((width * 1.5) / 2) * 2;
        const sh = Math.round((height * 1.5) / 2) * 2;
        if (req.kind === "reference-to-video" && refs.length) {
          const img = await editImage({ prompt: req.prompt, seed, label: `Mock · ${req.model.name}`, source: null, references: refs.map((r) => r.localPath), width: sw, height: sh });
          await fs.writeFile(plate, img.data);
        } else {
          await fs.writeFile(plate, await renderStill({ width: sw, height: sh, prompt: req.prompt || "Untitled", seed, caption: null, grain: 0.15 }));
        }
        still = plate;
      }
      const audioPath = await bed(duration);
      const r = await animateStill({
        dir: work,
        start: still,
        end: end?.localPath ?? null,
        width,
        height,
        durationSec: duration,
        motion,
        seed,
        overlay: overlayFor(req),
        audioPath,
        outPath: out,
        signal: ctx.signal,
      });
      return video(width, height, r.durationSec);
    }
    case "video-to-video": {
      const src = firstInput(req, "video", ["source_video", "driving_video", "reference"]);
      if (!src) fail("video-to-video needs a source video");
      const t = await videoFileTarget(src.localPath, req);
      const srcDur = (t.probe.durationMs ?? 5000) / 1000;
      const duration = clamp(req.params.durationSec ?? srcDur, 0.5, Math.min(srcDur, MAX_GEN_VIDEO_SEC));
      const r = await restyleVideo({
        dir: work,
        source: src.localPath,
        width: t.width,
        height: t.height,
        durationSec: duration,
        hue: (hashString(req.prompt) % 120) - 60,
        overlay: overlayFor(req),
        bedPath: t.probe.hasAudio ? null : await bed(duration),
        outPath: out,
        signal: ctx.signal,
      });
      return video(t.width, t.height, r.durationSec);
    }
    case "extend-video": {
      const src = firstInput(req, "video", ["source_video", "reference"]);
      if (!src) fail("extend-video needs a source video");
      const probe = await probeFile(src.localPath);
      if (!probe.width || !probe.height) fail("The source video could not be read");
      const { width, height } = fitEven(probe.width, probe.height, 1920);
      const extendSec = clamp(req.durationSec ?? req.params.durationSec ?? 5, 1, MAX_GEN_VIDEO_SEC);
      const r = await extendVideo({
        dir: work,
        source: src.localPath,
        width,
        height,
        extendSec,
        motion,
        seed,
        overlay: overlayFor(req),
        bedPath: await bed(extendSec),
        outPath: out,
        signal: ctx.signal,
      });
      return video(width, height, r.durationSec, { sourceDurationSec: (probe.durationMs ?? 0) / 1000, extendedBySec: extendSec });
    }
    case "upscale-video": {
      const src = firstInput(req, "video", ["source_video", "reference"]);
      if (!src) fail("upscale-video needs a source video");
      const probe = await probeFile(src.localPath);
      if (!probe.width || !probe.height) fail("The source video could not be read");
      const factor = clamp(req.params.scale ?? 2, 1, 4);
      const { width, height } = fitEven(probe.width * factor, probe.height * factor, 3840);
      const r = await upscaleVideo({ dir: work, source: src.localPath, width, height, outPath: out, signal: ctx.signal });
      return video(width, height, r.durationSec);
    }
    case "lipsync":
    case "talking-avatar": {
      const srcVideo = firstInput(req, "video", ["source_video", "reference"]);
      const image = firstInput(req, "image", ["source_image", "start_frame", "reference", "face"]);
      if (!srcVideo && !image) fail(`${req.kind} needs a source video or image`);
      const speech = await drivingAudio(ctx, srcVideo);
      const duration = clamp(speech.durationSec, 0.5, MAX_AUDIO_DRIVEN_SEC);
      const caption = req.params.text?.trim() || req.prompt || (req.kind === "lipsync" ? "Lip-sync" : "Talking avatar");
      if (srcVideo) {
        const t = await videoFileTarget(srcVideo.localPath, req);
        const r = await lipsyncVideo({ dir: work, source: srcVideo.localPath, audioPath: speech.path, durationSec: duration, width: t.width, height: t.height, overlay: overlayFor(req, caption), outPath: out, signal: ctx.signal });
        return video(t.width, t.height, r.durationSec, speech.words ? { words: speech.words } : undefined);
      }
      const { width, height } = await videoTarget(req, image!.localPath);
      const r = await animateStill({
        dir: work,
        start: image!.localPath,
        width,
        height,
        durationSec: duration,
        motion: "push_in",
        intensity: 0.25,
        seed,
        overlay: { ...overlayFor(req, caption), waveform: true },
        audioPath: speech.path,
        outPath: out,
        signal: ctx.signal,
      });
      return video(width, height, r.durationSec, speech.words ? { words: speech.words } : undefined);
    }
    case "motion-transfer": {
      const image = firstInput(req, "image", ["source_image", "reference", "start_frame", "face"]);
      const driving = firstInput(req, "video", ["driving_video", "source_video", "reference"]);
      if (!image || !driving) fail("motion-transfer needs a character image and a driving video");
      const probe = await probeFile(driving.localPath);
      const duration = clamp((probe.durationMs ?? 5000) / 1000, 1, 30);
      const { width, height } = await videoTarget(req, image.localPath);
      const r = await motionTransferVideo({ dir: work, source: driving.localPath, image: image.localPath, durationSec: duration, seed, width, height, overlay: overlayFor(req), outPath: out, signal: ctx.signal });
      return video(width, height, r.durationSec);
    }
    case "face-swap-video": {
      const src = firstInput(req, "video", ["source_video", "reference"]);
      const face = firstInput(req, "image", ["face", "reference", "source_image"]);
      if (!src || !face) fail("face-swap-video needs a source video and a face image");
      const t = await videoFileTarget(src.localPath, req);
      const r = await faceSwapVideo({ dir: work, source: src.localPath, face: face.localPath, durationSec: Math.min(MAX_AUDIO_DRIVEN_SEC, (t.probe.durationMs ?? 5000) / 1000), width: t.width, height: t.height, overlay: overlayFor(req), outPath: out, signal: ctx.signal });
      return video(t.width, t.height, r.durationSec);
    }
    default:
      fail(`Unsupported video task ${req.kind}`);
  }
}

// ---------------------------------------------------------------------------
// Audio / text
// ---------------------------------------------------------------------------

/** Transcript text for speech-to-text: explicit text, then what we know about the asset. */
async function transcriptFor(req: ProviderRequest, input: ResolvedInput | undefined): Promise<string | null> {
  if (req.params.text?.trim()) return req.params.text.trim();
  if (input) {
    const asset = await getAsset(input.assetId);
    const meta = (asset?.metadata ?? {}) as Record<string, unknown>;
    for (const key of ["transcript", "text"]) {
      const v = meta[key];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    const words = meta.words;
    if (Array.isArray(words) && words.length) {
      return words
        .map((w) => (w && typeof w === "object" && "text" in w ? String((w as { text: unknown }).text) : ""))
        .filter(Boolean)
        .join(" ");
    }
  }
  return req.prompt?.trim() || null;
}

async function renderAudio(ctx: RenderCtx): Promise<ProviderOutput[]> {
  const { req, dir } = ctx;
  switch (req.kind) {
    case "text-to-speech": {
      const text = (req.params.text ?? req.prompt ?? "").trim();
      if (!text) fail("text-to-speech needs text");
      const out = path.join(dir, "speech.mp3");
      const r = await synthesizeSpeech(text, { voiceId: req.params.voiceId, seed: ctx.seed, outPath: out, signal: ctx.signal });
      return [
        { kind: "audio", localPath: out, mime: "audio/mpeg", durationSec: r.durationSec },
        { kind: "json", json: { text, voiceId: req.params.voiceId ?? null, words: r.words, durationMs: Math.round(r.durationSec * 1000) } },
      ];
    }
    case "music": {
      const duration = clamp(req.durationSec ?? req.params.durationSec ?? req.model.defaults?.durationSec ?? 30, 1, 600);
      const out = path.join(dir, "music.mp3");
      await renderMusic(req.prompt || "cinematic score", duration, ctx.seed, out, ctx.signal);
      return [{ kind: "audio", localPath: out, mime: "audio/mpeg", durationSec: duration }];
    }
    case "sound-effect": {
      const duration = clamp(req.durationSec ?? req.params.durationSec ?? req.model.defaults?.durationSec ?? 4, 0.5, 120);
      const out = path.join(dir, "sfx.mp3");
      await renderSfx(req.prompt || "ambience", duration, ctx.seed, out, ctx.signal);
      return [{ kind: "audio", localPath: out, mime: "audio/mpeg", durationSec: duration }];
    }
    case "video-to-audio": {
      const src = firstInput(req, "video", ["source_video", "driving_video", "reference"]);
      if (!src) fail("video-to-audio needs a source video");
      const probe = await probeFile(src.localPath);
      const duration = clamp((probe.durationMs ?? 5000) / 1000, 0.5, MAX_AUDIO_DRIVEN_SEC);
      const out = path.join(dir, "soundtrack.m4a");
      await renderAmbience(req.prompt || "cinematic ambience", duration, ctx.seed, out, ctx.signal);
      return [{ kind: "audio", localPath: out, mime: "audio/mp4", durationSec: duration }];
    }
    case "speech-to-text": {
      const src = firstInput(req, "audio", ["source_audio", "reference"]) ?? firstInput(req, "video", ["source_video", "reference"]);
      if (!src) fail("speech-to-text needs an audio or video input");
      const probe = await probeFile(src.localPath).catch(() => null);
      const durationMs = probe?.durationMs ?? null;
      const text = (await transcriptFor(req, src)) ?? `[unintelligible speech, ${Math.round((durationMs ?? 0) / 1000)} s]`;
      const plan = planWordTimings(text);
      // Stretch the planned timings over the real audio length when known.
      const k = durationMs ? durationMs / Math.max(1, plan.durationMs) : 1;
      const words = plan.words.map((w) => ({ text: w.text, startMs: Math.round(w.startMs * k), endMs: Math.round(w.endMs * k) }));
      return [
        { kind: "text", text, mime: "text/plain" },
        { kind: "json", json: { text, words, language: req.params.language ?? "en", durationMs } },
      ];
    }
    default:
      return fail(`Unsupported audio task ${req.kind}`);
  }
}

async function render(req: ProviderRequest, dir: string, ctx: Pick<ProviderContext, "signal" | "log">): Promise<ProviderOutput[]> {
  const seed = req.params.seed ?? hashString(`${req.model.id}|${req.kind}|${req.prompt}`);
  const rctx: RenderCtx = { req, dir, seed, signal: ctx.signal, log: ctx.log };
  switch (req.kind) {
    case "text-to-image":
    case "image-to-image":
    case "image-edit":
    case "inpaint":
    case "outpaint":
    case "upscale-image":
    case "remove-background":
    case "relight":
    case "face-swap-image":
    case "virtual-try-on":
      return renderImages(rctx);
    case "text-to-video":
    case "image-to-video":
    case "frames-to-video":
    case "reference-to-video":
    case "video-to-video":
    case "extend-video":
    case "upscale-video":
    case "lipsync":
    case "talking-avatar":
    case "motion-transfer":
    case "face-swap-video": {
      const n = outputCount(req, 4);
      const outputs: ProviderOutput[] = [];
      for (let i = 0; i < n; i++) outputs.push(...(await renderVideo(rctx, i)));
      return outputs;
    }
    case "text-to-speech":
    case "sound-effect":
    case "music":
    case "video-to-audio":
    case "speech-to-text":
      return renderAudio(rctx);
    default: {
      const exhaustive: never = req.kind;
      return fail(`Unsupported task ${String(exhaustive)}`);
    }
  }
}

interface MockState {
  dir: string;
  startedAt: number;
  readyAt: number;
  outputs: ProviderOutput[];
  [key: string]: unknown;
}

function isMockState(state: Record<string, unknown>): state is MockState {
  return typeof state.dir === "string" && typeof state.readyAt === "number" && Array.isArray(state.outputs);
}

async function outputsPresent(outputs: ProviderOutput[]): Promise<boolean> {
  for (const o of outputs) if (o.localPath && !(await fileExists(o.localPath))) return false;
  return true;
}

async function renderInto(req: ProviderRequest, externalId: string, ctx: Pick<ProviderContext, "signal" | "log">): Promise<{ dir: string; outputs: ProviderOutput[] }> {
  const dir = path.join(mockTempRoot(), externalId);
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  try {
    return { dir, outputs: await render(req, dir, ctx) };
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true });
    if (err instanceof ProviderError) throw err;
    if (ctx.signal.aborted) throw new ProviderError("Canceled", false);
    const message = err instanceof Error ? err.message : String(err);
    throw new ProviderError(`Mock render failed: ${message.split("\n").slice(0, 3).join(" ")}`, false);
  }
}

export const mockAdapter: ProviderAdapter = {
  info: {
    id: "mock",
    label: "Offline preview",
    description: "Renders placeholder media locally (sharp + FFmpeg) for any model when no provider key is configured.",
    website: "",
    credentialFields: [],
    envVars: [],
  },
  envCredentials: () => ({}),

  async submit(req: ProviderRequest, ctx: ProviderContext): Promise<SubmitResult> {
    void sweepMockTemp();
    const externalId = `mock_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
    const startedAt = Date.now();
    const { dir, outputs } = await renderInto(req, externalId, ctx);
    // Simulated queue latency: ready 1–2 s after submission (at least 0.5 s after the
    // render finished), so callers always see `pending` and a progress update first.
    const now = Date.now();
    const readyAt = Math.max(startedAt + 1000 + (hashString(externalId) % 1000), now + 500);
    const state: MockState = { dir, startedAt, readyAt, outputs };
    ctx.log(`mock rendered ${outputs.length} output(s) for ${req.kind} in ${now - startedAt} ms`);
    return { type: "pending", externalId, state, pollAfterMs: Math.max(250, Math.round((readyAt - now) / 2)) };
  },

  async poll(req: ProviderRequest, externalId: string, state: Record<string, unknown>, ctx: ProviderContext): Promise<PollResult> {
    if (!isMockState(state)) {
      // Unknown state (e.g. restored from an older run): render again.
      const r = await renderInto(req, externalId, ctx);
      return { type: "completed", outputs: r.outputs };
    }
    const now = Date.now();
    if (now < state.readyAt) {
      const span = Math.max(1, state.readyAt - state.startedAt);
      return { type: "pending", progress: clamp((now - state.startedAt) / span, 0, 0.95), message: "Rendering preview", pollAfterMs: Math.max(200, state.readyAt - now) };
    }
    if (!(await outputsPresent(state.outputs))) {
      // Scratch files live on the machine that ran submit(); re-render deterministically.
      const r = await renderInto(req, externalId, ctx);
      return { type: "completed", outputs: r.outputs };
    }
    return { type: "completed", outputs: state.outputs };
  },

  async cancel(_req: ProviderRequest, externalId: string): Promise<void> {
    if (!/^mock_[a-z0-9]+$/.test(externalId)) return;
    await fs.rm(path.join(mockTempRoot(), externalId), { recursive: true, force: true });
  },
};

registerProvider(mockAdapter);
