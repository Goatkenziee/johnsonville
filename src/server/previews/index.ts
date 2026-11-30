import "server-only";
/**
 * Real previews for styles, camera presets and effects (what you'll get before you click),
 * rendered with the best configured models and stored under `keys.preset(id)`; the id ->
 * storage key map lives in app_settings key "previews".
 *
 *  - style  (video pipeline): style keyframe (recommended image model) -> 5 s image-to-video
 *  - style  (stills pipeline): two keyframes + narrated sample line -> Ken Burns montage
 *    rendered by the timeline renderer (captions burned when the style has them)
 *  - camera preset / effect: a 4 s text-to-video clip with the preset on a neutral subject
 *  - mock mode (a model would be served by the offline mock): a designed preview card,
 *    animated with a slow push, so the whole pipeline is testable without keys.
 *
 * Runs as the re-entrant `previews.generate` job (admin POST /api/v1/admin/previews or
 * `pnpm previews`). Generations are billed to the admin who started it (0 in mock mode).
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { appSettings, jobs } from "@/server/db/schema";
import { assetLocalFile, getAssets } from "@/server/assets";
import { renderTimeline } from "@/server/editor";
import { createGeneration, getGenerationsStatus } from "@/server/generation";
import { enqueue, type JobContext, type JobOutcome } from "@/server/jobs";
import { runFfmpeg } from "@/server/media";
import { selectRoute } from "@/server/providers/registry";
import { storage, keys } from "@/server/storage";
import { getModel, listModels, type ModelDef } from "@/lib/models";
import { CAMERA_MOTIONS, EFFECTS, type Preset } from "@/lib/presets";
import { STYLES, getStyle, type StyleDef } from "@/lib/director/styles";
import { renderSettingsSchema, type Timeline } from "@/lib/timeline/schema";
import type { InputRef, TaskKind } from "@/lib/types/generation";

export const PREVIEWS_JOB = "previews.generate";
export const PREVIEWS_SETTINGS_KEY = "previews";
const TOP_CAMERA = 24;
const TOP_EFFECTS = 12;
const POLL_MS = 6_000;

export interface PreviewEntry {
  key: string;
  mime: string;
  kind: "video" | "image";
  /** True when rendered as a mock preview card (no real model was configured). */
  mock: boolean;
  modelIds: string[];
  updatedAt: string;
}
export type PreviewMap = Record<string, PreviewEntry>;

export interface PreviewTarget {
  /** "style:<id>" | "preset:<id>" */
  id: string;
  type: "style" | "camera" | "effect";
  name: string;
  description: string;
}

export interface PreviewsJobPayload {
  userId: string;
  /** Limit to these target ids (default: every style + top camera presets + top effects). */
  only?: string[];
  /** Re-render targets that already have a preview. */
  force?: boolean;
}

// ---------------------------------------------------------------------------
// Map (app_settings) + URLs
// ---------------------------------------------------------------------------

const cache: { map: PreviewMap | null; at: number } = { map: null, at: 0 };

export async function getPreviewMap(): Promise<PreviewMap> {
  if (cache.map && Date.now() - cache.at < 60_000) return cache.map;
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, PREVIEWS_SETTINGS_KEY)).limit(1);
  const map = row?.value && typeof row.value === "object" ? (row.value as PreviewMap) : {};
  cache.map = map;
  cache.at = Date.now();
  return map;
}

async function savePreviewEntry(id: string, entry: PreviewEntry): Promise<void> {
  // Merge atomically so parallel runs don't drop each other's entries.
  await db
    .insert(appSettings)
    .values({ key: PREVIEWS_SETTINGS_KEY, value: { [id]: entry } })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: sql`${appSettings.value} || ${JSON.stringify({ [id]: entry })}::jsonb`, updatedAt: sql`now()` } });
  cache.map = null;
}

/** Browser URL for a preview id ("style:anime", "preset:dolly-in"), or null when none is rendered. */
export async function previewUrlFor(id: string, map?: PreviewMap): Promise<string | null> {
  const entry = (map ?? (await getPreviewMap()))[id];
  if (!entry) return null;
  const s = storage();
  return s.publicUrl(entry.key) ?? (await s.signedUrl(entry.key, 7 * 24 * 3600));
}

/** previewUrl for many ids at once. */
export async function previewUrls(ids: string[]): Promise<Map<string, string>> {
  const map = await getPreviewMap();
  const out = new Map<string, string>();
  for (const id of ids) {
    const url = await previewUrlFor(id, map);
    if (url) out.set(id, url);
  }
  return out;
}

export function previewTargets(): PreviewTarget[] {
  const presets = (list: Preset[], n: number, type: "camera" | "effect") => list.slice(0, n).map((p) => ({ id: `preset:${p.id}`, type, name: p.name, description: p.description }));
  return [...STYLES.map((s) => ({ id: `style:${s.id}`, type: "style" as const, name: s.name, description: s.description })), ...presets(CAMERA_MOTIONS, TOP_CAMERA, "camera"), ...presets(EFFECTS, TOP_EFFECTS, "effect")];
}

/** Start (or find the running) previews job. */
export async function enqueuePreviews(payload: PreviewsJobPayload) {
  const known = new Set(previewTargets().map((t) => t.id));
  const only = payload.only?.filter((id) => known.has(id));
  return enqueue(PREVIEWS_JOB, { userId: payload.userId, ...(only?.length ? { only } : {}), force: !!payload.force }, { userId: payload.userId, refType: "previews", refId: "all", maxAttempts: 2, priority: 1, dedupeKey: `previews:${crypto.randomUUID()}` });
}

// ---------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------

function hue(text: string): number {
  return parseInt(crypto.createHash("sha1").update(text).digest("hex").slice(0, 6), 16) % 360;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}

function wrap(text: string, max: number, lines: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/)) {
    if ((cur + " " + w).trim().length > max) {
      out.push(cur.trim());
      cur = w;
      if (out.length === lines) break;
    } else cur += ` ${w}`;
  }
  if (out.length < lines && cur.trim()) out.push(cur.trim());
  return out.slice(0, lines);
}

/** Designed preview card (PNG) for mock mode. */
export async function renderPreviewCard(target: PreviewTarget, size: { width: number; height: number }): Promise<Buffer> {
  const { width: w, height: h } = size;
  const a = hue(target.id);
  const b = (a + 50) % 360;
  const label = target.type === "style" ? "STYLE" : target.type === "camera" ? "CAMERA MOVE" : "EFFECT";
  const scale = Math.min(w, h) / 720;
  const title = wrap(target.name, Math.round(w / (34 * scale)), 2);
  const desc = wrap(target.description, Math.round(w / (17 * scale)), 3);
  const fs1 = Math.round(54 * scale);
  const fs2 = Math.round(24 * scale);
  const y0 = Math.round(h * 0.52);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${a},55%,22%)"/><stop offset="1" stop-color="hsl(${b},60%,8%)"/></linearGradient>
  <radialGradient id="r" cx="0.75" cy="0.25" r="0.6"><stop offset="0" stop-color="hsl(${b},80%,60%)" stop-opacity="0.45"/><stop offset="1" stop-color="hsl(${b},80%,60%)" stop-opacity="0"/></radialGradient></defs>
  <rect width="100%" height="100%" fill="url(#g)"/><rect width="100%" height="100%" fill="url(#r)"/>
  <circle cx="${Math.round(w * 0.78)}" cy="${Math.round(h * 0.28)}" r="${Math.round(Math.min(w, h) * 0.16)}" fill="none" stroke="hsl(${a},70%,70%)" stroke-opacity="0.35" stroke-width="${Math.round(3 * scale)}"/>
  <text x="${Math.round(48 * scale)}" y="${Math.round(64 * scale)}" font-family="Inter, DejaVu Sans, sans-serif" font-size="${Math.round(18 * scale)}" letter-spacing="4" fill="hsl(${a},60%,80%)">${label} · PREVIEW</text>
  ${title.map((t, i) => `<text x="${Math.round(48 * scale)}" y="${y0 + i * Math.round(fs1 * 1.1)}" font-family="Inter, DejaVu Sans, sans-serif" font-size="${fs1}" font-weight="700" fill="#ffffff">${esc(t)}</text>`).join("")}
  ${desc.map((t, i) => `<text x="${Math.round(48 * scale)}" y="${y0 + title.length * Math.round(fs1 * 1.1) + Math.round(16 * scale) + i * Math.round(fs2 * 1.35)}" font-family="Inter, DejaVu Sans, sans-serif" font-size="${fs2}" fill="#ffffffcc">${esc(t)}</text>`).join("")}
</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** Animate a still into a short mp4 (slow push-in). */
async function stillToClip(png: string, out: string, size: { width: number; height: number }, seconds: number, signal?: AbortSignal): Promise<void> {
  const fps = 24;
  const frames = Math.round(seconds * fps);
  await runFfmpeg(
    [
      "-y",
      "-loop", "1",
      "-i", png,
      "-vf", `scale=${size.width * 2}:${size.height * 2},zoompan=z='min(zoom+0.0012,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${size.width}x${size.height}:fps=${fps},format=yuv420p`,
      "-t", String(seconds),
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-movflags", "+faststart",
      out,
    ],
    { signal },
  );
}

async function storeFile(id: string, file: string, entry: Omit<PreviewEntry, "key" | "updatedAt">): Promise<PreviewEntry> {
  const ext = entry.mime === "video/mp4" ? "mp4" : entry.mime === "image/png" ? "png" : "jpg";
  const key = keys.preset(id.replace(/[^a-z0-9:_-]/gi, "_").replace(":", "/"), ext);
  await storage().putFile(key, file, { contentType: entry.mime });
  const full: PreviewEntry = { ...entry, key, updatedAt: new Date().toISOString() };
  await savePreviewEntry(id, full);
  return full;
}

async function isMockRoute(userId: string, model: ModelDef | undefined, kind: TaskKind): Promise<boolean> {
  if (!model) return true;
  const route = await selectRoute(userId, model, kind).catch(() => null);
  return !route || route.adapter.info.id === "mock";
}

function bestModel(kind: TaskKind, prefer: Array<string | null | undefined>): ModelDef | undefined {
  for (const id of prefer) {
    const m = id ? getModel(id) : undefined;
    if (m?.kinds.includes(kind)) return m;
  }
  return listModels()
    .filter((m) => m.kinds.includes(kind))
    .sort((a, b) => b.quality - a.quality || b.speed - a.speed)[0];
}

// ---------------------------------------------------------------------------
// Job
// ---------------------------------------------------------------------------

interface TargetState {
  phase?: "start" | "keyframes" | "clip" | "narration";
  gens?: string[];
  frames?: string[];
  narrationGen?: string | null;
  models?: string[];
}
interface PreviewsState {
  queue?: string[];
  current?: TargetState;
  done?: string[];
  failed?: Array<{ id: string; error: string }>;
  [k: string]: unknown;
}

async function startGen(ctx: JobContext<PreviewsJobPayload>, key: string, req: { kind: TaskKind; modelId: string; prompt: string; aspectRatio: string; durationSec?: number; cameraMotionId?: string; effectId?: string; text?: string; inputs?: InputRef[] }): Promise<string> {
  const row = await createGeneration(ctx.payload.userId, {
    kind: req.kind,
    modelId: req.modelId,
    params: { prompt: req.prompt, aspectRatio: req.aspectRatio as never, durationSec: req.durationSec, cameraMotionId: req.cameraMotionId, effectId: req.effectId, text: req.text, numOutputs: req.kind.includes("image") ? 1 : undefined },
    inputs: req.inputs ?? [],
    idempotencyKey: `preview:${ctx.job.id}:${key}`.slice(0, 200),
  });
  await db.update(jobs).set({ parentJobId: ctx.job.id }).where(and(eq(jobs.refType, "generation"), eq(jobs.refId, row.id), isNull(jobs.parentJobId)));
  return row.id;
}

/** null while pending; asset ids (possibly empty on failure) once finished. */
async function genOutputs(ids: string[]): Promise<{ assetIds: string[]; errors: string[] } | null> {
  const rows = await getGenerationsStatus(ids);
  if (rows.some((r) => r.status === "queued" || r.status === "running")) return null;
  return { assetIds: rows.flatMap((r) => (r.status === "succeeded" ? r.outputAssetIds : [])), errors: rows.filter((r) => r.status !== "succeeded").map((r) => r.error ?? r.status) };
}

async function withTemp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "previews-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function copyAssetTo(id: string, assetId: string, entry: Omit<PreviewEntry, "key" | "updatedAt">): Promise<PreviewEntry | null> {
  const [asset] = await getAssets([assetId]);
  if (!asset) return null;
  const local = await assetLocalFile(asset);
  try {
    return await storeFile(id, local.path, { ...entry, mime: asset.mime });
  } finally {
    await local.cleanup().catch(() => {});
  }
}

async function renderMockCard(ctx: JobContext<PreviewsJobPayload>, target: PreviewTarget, style?: StyleDef): Promise<void> {
  const size = style?.aspectRatio === "9:16" ? { width: 720, height: 1280 } : { width: 1280, height: 720 };
  await withTemp(async (dir) => {
    const png = path.join(dir, "card.png");
    await fs.writeFile(png, await renderPreviewCard(target, size));
    const mp4 = path.join(dir, "preview.mp4");
    await stillToClip(png, mp4, size, 4, ctx.signal);
    await storeFile(target.id, mp4, { mime: "video/mp4", kind: "video", mock: true, modelIds: [] });
  });
}

/** Advance one target; true when finished (stored or failed), false while waiting. */
async function advanceTarget(ctx: JobContext<PreviewsJobPayload>, target: PreviewTarget, st: TargetState): Promise<boolean> {
  const userId = ctx.payload.userId;
  const style = target.type === "style" ? getStyle(target.id.slice("style:".length)) : undefined;
  const presetId = target.type === "style" ? undefined : target.id.slice("preset:".length);
  const aspect = style?.aspectRatio ?? "16:9";

  if (!st.phase) {
    if (style) {
      const image = bestModel("text-to-image", [style.recommendedModels.image, "nano-banana-pro"]);
      if (await isMockRoute(userId, image, "text-to-image")) {
        await renderMockCard(ctx, target, style);
        return true;
      }
      const shots = style.pipeline.mode === "stills" ? 2 : 1;
      st.gens = [];
      for (let i = 0; i < shots; i++) {
        st.gens.push(await startGen(ctx, `${target.id}:kf:${i}`, { kind: "text-to-image", modelId: image!.id, prompt: `${style.promptPrefix}. ${style.sampleTopic}${i ? ", a different angle later in the story" : ""}. No text.`, aspectRatio: aspect }));
      }
      if (style.pipeline.mode === "stills" && style.pipeline.narration.enabled) {
        const tts = bestModel("text-to-speech", ["elevenlabs-tts"]);
        st.narrationGen = tts && !(await isMockRoute(userId, tts, "text-to-speech")) ? await startGen(ctx, `${target.id}:tts`, { kind: "text-to-speech", modelId: tts.id, prompt: style.pipeline.narration.voice, text: `This is the story of ${style.sampleTopic}.`, aspectRatio: aspect }) : null;
      }
      st.models = [image!.id];
      st.phase = "keyframes";
      return false;
    }
    const video = bestModel("text-to-video", ["kling-4", "veo-3.1", "seedance-2.5"]);
    if (await isMockRoute(userId, video, "text-to-video")) {
      await renderMockCard(ctx, target);
      return true;
    }
    st.gens = [
      await startGen(ctx, `${target.id}:clip`, {
        kind: "text-to-video",
        modelId: video!.id,
        prompt: target.type === "camera" ? "A lone traveler in a red coat on a cliff edge above the sea at golden hour, cinematic" : "A dancer in a flowing white dress in an empty warehouse lit by a single window, cinematic",
        aspectRatio: "16:9",
        durationSec: 4,
        ...(target.type === "camera" ? { cameraMotionId: presetId } : { effectId: presetId }),
      }),
    ];
    st.models = [video!.id];
    st.phase = "clip";
    return false;
  }

  if (st.phase === "keyframes" && style) {
    const out = await genOutputs([...(st.gens ?? []), ...(st.narrationGen ? [st.narrationGen] : [])]);
    if (!out) return false;
    const imgs = (await getAssets(out.assetIds)).filter((a) => a.kind === "image");
    if (!imgs.length) throw new Error(`keyframes failed: ${out.errors.join("; ") || "no output"}`);
    st.frames = imgs.map((a) => a.id);
    if (style.pipeline.mode === "video") {
      const video = bestModel("image-to-video", [style.recommendedModels.video, "kling-4"]);
      if (!video || (await isMockRoute(userId, video, "image-to-video"))) {
        await copyAssetTo(target.id, imgs[0]!.id, { mime: imgs[0]!.mime, kind: "image", mock: false, modelIds: st.models ?? [] });
        return true;
      }
      st.gens = [await startGen(ctx, `${target.id}:i2v`, { kind: "image-to-video", modelId: video.id, prompt: `${style.sampleTopic}. Natural cinematic motion.`, aspectRatio: aspect, durationSec: 5, inputs: [{ role: "start_frame", assetId: imgs[0]!.id }] })];
      st.models = [...(st.models ?? []), video.id];
      st.phase = "clip";
      return false;
    }
    // Stills montage: keyframes with Ken Burns + narration + burned captions.
    const audio = (await getAssets(out.assetIds)).find((a) => a.kind === "audio");
    const per = Math.max(2500, Math.round((audio?.durationMs ?? 5000) / imgs.length) + 400);
    const width = aspect === "9:16" ? 720 : 1280;
    const height = aspect === "9:16" ? 1280 : 720;
    const timeline: Timeline = {
      version: 1,
      width,
      height,
      fps: 24,
      background: "#000000",
      markers: [],
      tracks: [
        { id: "video", type: "video", name: "Picture", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: imgs.map((a, i) => ({ id: `i${i}`, type: "image" as const, startMs: i * per, assetId: a.id, durationMs: per, fit: "cover" as const, motion: i % 2 ? ("pan_right" as const) : ("zoom_in" as const), ...(i ? { transitionIn: { type: "dissolve" as const, durationMs: 600 } } : {}) })) },
        { id: "dialogue", type: "audio", name: "Narration", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: audio ? [{ id: "n", type: "audio" as const, startMs: 300, assetId: audio.id, inMs: 0, outMs: audio.durationMs ?? per, volume: 1, fadeInMs: 0, fadeOutMs: 60, role: "dialogue" as const }] : [] },
        { id: "subtitles", type: "subtitle", name: "Captions", muted: !style.pipeline.captions.enabled, locked: false, volume: 1, duckUnderDialogue: false, clips: style.pipeline.captions.enabled ? [{ id: "c", type: "subtitle" as const, startMs: 300, endMs: Math.min(per * imgs.length, 300 + (audio?.durationMs ?? 4000)), text: `This is the story of ${style.sampleTopic}.` }] : [] },
      ],
    };
    const render = await renderTimeline({ userId, timeline, settings: renderSettingsSchema.parse({ resolution: "720p", burnSubtitles: style.pipeline.captions.enabled, sidecarSubtitles: false }), title: `Preview · ${style.name}`, signal: ctx.signal });
    await copyAssetTo(target.id, render.outputAssetId, { mime: "video/mp4", kind: "video", mock: false, modelIds: st.models ?? [] });
    return true;
  }

  if (st.phase === "clip") {
    const out = await genOutputs(st.gens ?? []);
    if (!out) return false;
    const clip = (await getAssets(out.assetIds)).find((a) => a.kind === "video");
    if (!clip) throw new Error(`clip failed: ${out.errors.join("; ") || "no output"}`);
    await copyAssetTo(target.id, clip.id, { mime: clip.mime, kind: "video", mock: false, modelIds: st.models ?? [] });
    return true;
  }
  return true;
}

export async function runPreviewsJob(ctx: JobContext<PreviewsJobPayload>): Promise<JobOutcome> {
  const state = ctx.state as PreviewsState;
  if (!state.queue) {
    const existing = await getPreviewMap();
    const all = previewTargets();
    state.queue = all.map((t) => t.id).filter((id) => (!ctx.payload.only?.length || ctx.payload.only.includes(id)) && (ctx.payload.force || !existing[id]));
    state.done = [];
    state.failed = [];
  }
  const targets = new Map(previewTargets().map((t) => [t.id, t]));
  const started = Date.now();
  while (state.queue.length) {
    const id = state.queue[0]!;
    const target = targets.get(id);
    state.current ??= {};
    let finished = true;
    try {
      if (target) finished = await advanceTarget(ctx, target, state.current);
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      state.failed!.push({ id, error: err instanceof Error ? err.message : String(err) });
      ctx.log(`preview ${id} failed`, err instanceof Error ? err.message : err);
    }
    if (!finished) return { status: "wait", delayMs: POLL_MS, state, progress: (state.done!.length + 0.5) / (state.done!.length + state.queue.length) };
    state.queue.shift();
    state.current = undefined;
    if (!state.failed!.some((f) => f.id === id)) state.done!.push(id);
    await ctx.saveState(state);
    // Yield the worker slot every so often on long mock runs.
    if (Date.now() - started > 60_000 && state.queue.length) return { status: "wait", delayMs: 10, state, progress: state.done!.length / (state.done!.length + state.queue.length) };
  }
  return { status: "done", result: { done: state.done, failed: state.failed } };
}
