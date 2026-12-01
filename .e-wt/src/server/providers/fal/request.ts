import "server-only";
/**
 * Provider-neutral request building blocks shared by the fal, Higgsfield and Replicate
 * mappers: the resolved media URLs by role, the mapper context, and small coercion helpers
 * (nearest enum value, duration snapping, image sizes) so each per-endpoint mapper stays a
 * short, pure function that is easy to test table-driven.
 */
import { nativePresetParams } from "@/lib/presets";
import type { AspectRatio, GenerationParams, Resolution, TaskKind } from "@/lib/types/generation";
import type { ModelDef, ModelRoute } from "@/lib/models/types";
import { ProviderError, type ProviderRequest, type ResolvedInput } from "../types";

/** Provider-reachable URLs of the request inputs, grouped by role. */
export interface MediaUrls {
  startFrame?: string;
  endFrame?: string;
  /** Extra `start_frame` inputs after the first, in order (keyframes between start and end). */
  middleFrames: string[];
  /** Reference / style images (identity, product, style). */
  references: string[];
  referenceVideos: string[];
  referenceAudios: string[];
  sourceImage?: string;
  sourceVideo?: string;
  sourceAudio?: string;
  mask?: string;
  face?: string;
  garment?: string;
  drivingVideo?: string;
  /** Pixel size of the primary image input (source / start frame) when known. */
  sourceSize?: { width: number; height: number };
  /** Duration of the primary video / audio input when known. */
  sourceDurationSec?: number;
}

export interface MapCtx {
  kind: TaskKind;
  endpoint: string;
  model: ModelDef;
  route: ModelRoute;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: AspectRatio;
  resolution?: Resolution;
  durationSec?: number;
  params: GenerationParams;
  media: MediaUrls;
}

export interface MapResult {
  body: Record<string, unknown>;
  /** Endpoint override (e.g. Veo image-to-video with an end frame → first-last-frame). */
  endpoint?: string;
  /** Keys whose empty values ("" / []) must be sent anyway. */
  keep?: string[];
}

export type Mapper = (c: MapCtx) => MapResult;

/** Group resolved inputs by role; `toUrl` returns the provider-reachable URL of each. */
export async function collectMedia(inputs: ResolvedInput[], toUrl: (input: ResolvedInput) => Promise<string>): Promise<MediaUrls> {
  const media: MediaUrls = { middleFrames: [], references: [], referenceVideos: [], referenceAudios: [] };
  for (const input of inputs) {
    const url = await toUrl(input);
    switch (input.role) {
      case "start_frame":
        if (!media.startFrame) media.startFrame = url;
        else media.middleFrames.push(url);
        break;
      case "end_frame":
        media.endFrame = url;
        break;
      case "reference":
      case "style":
        if (input.kind === "video") media.referenceVideos.push(url);
        else if (input.kind === "audio") media.referenceAudios.push(url);
        else media.references.push(url);
        break;
      case "source_image":
        media.sourceImage ??= url;
        break;
      case "source_video":
        media.sourceVideo ??= url;
        break;
      case "source_audio":
        media.sourceAudio ??= url;
        break;
      case "mask":
        media.mask = url;
        break;
      case "face":
        media.face = url;
        break;
      case "garment":
        media.garment = url;
        break;
      case "driving_video":
        media.drivingVideo = url;
        break;
    }
  }
  const primaryImage =
    inputs.find((i) => i.role === "source_image") ?? inputs.find((i) => i.role === "start_frame") ?? inputs.find((i) => i.kind === "image");
  if (primaryImage?.width && primaryImage.height) media.sourceSize = { width: primaryImage.width, height: primaryImage.height };
  const primaryTimed = inputs.find((i) => i.role === "source_video") ?? inputs.find((i) => i.role === "source_audio") ?? inputs.find((i) => i.durationMs);
  if (primaryTimed?.durationMs) media.sourceDurationSec = primaryTimed.durationMs / 1000;
  return media;
}

export function buildMapCtx(req: ProviderRequest, media: MediaUrls): MapCtx {
  return {
    kind: req.kind,
    endpoint: req.route.endpoint,
    model: req.model,
    route: req.route,
    prompt: req.prompt,
    negativePrompt: req.negativePrompt ?? req.params.negativePrompt,
    aspectRatio: req.aspectRatio ?? req.params.aspectRatio ?? req.model.defaults?.aspectRatio,
    resolution: req.resolution ?? req.params.resolution ?? req.model.defaults?.resolution,
    durationSec: req.durationSec ?? req.params.durationSec ?? req.model.defaults?.durationSec,
    params: req.params,
    media,
  };
}

/** Merge mapper output with route static params and user passthrough (`params.extra`). */
export function finalizeBody(c: MapCtx, mapped: Record<string, unknown>, keep: string[] = []): Record<string, unknown> {
  const extra = Object.fromEntries(Object.entries(c.params.extra ?? {}).filter(([k]) => !k.startsWith("_")));
  return compact({ ...mapped, ...(c.route.params ?? {}), ...extra }, keep);
}

/** Drop undefined / null values, empty strings and empty arrays (many schemas reject them). */
export function compact(o: Record<string, unknown>, keep: string[] = []): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(o).filter(([k, v]) => {
      if (v === undefined || v === null) return false;
      if (keep.includes(k)) return true;
      if (v === "") return false;
      if (Array.isArray(v) && v.length === 0) return false;
      return true;
    }),
  );
}

export function need<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null || value === "") throw new ProviderError(`Missing required input: ${what}`, false, 400);
  return value;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const clampInt = (v: number, lo: number, hi: number): number => clamp(Math.round(v), lo, hi);
export const snap = (v: number, options: readonly number[]): number =>
  options.reduce((best, o) => (Math.abs(o - v) < Math.abs(best - v) ? o : best), options[0]!);

/** Duration in seconds (requested or model default or `fallback`). */
export function seconds(c: MapCtx, fallback = 5): number {
  const d = c.durationSec ?? fallback;
  return Number.isFinite(d) && d > 0 ? d : fallback;
}

/** Requested aspect ratio when allowed, else `fallback` (undefined = omit the field). */
export function aspect<T extends string>(c: MapCtx, allowed: readonly T[], fallback?: T): T | undefined {
  const a = c.aspectRatio as string | undefined;
  return a && (allowed as readonly string[]).includes(a) ? (a as T) : fallback;
}

/** Approximate vertical pixels of a resolution label (image "1k/2k/4k" mapped to video heights). */
const RES_RANK: Record<Resolution, number> = {
  "480p": 480,
  "540p": 540,
  "720p": 720,
  "1080p": 1080,
  "1440p": 1440,
  "2160p": 2160,
  "1k": 1080,
  "2k": 1440,
  "4k": 2160,
};

/**
 * Map our resolution to an endpoint's enum: `table` maps our labels to the endpoint's values;
 * an unlisted request picks the nearest listed label; nothing requested → `fallback`.
 */
export function res<T extends string>(c: MapCtx, table: Partial<Record<Resolution, T>>, fallback: T): T {
  const r = c.resolution;
  if (!r) return fallback;
  const direct = table[r];
  if (direct) return direct;
  const want = RES_RANK[r];
  let best: T = fallback;
  let bestDiff = Infinity;
  for (const [label, value] of Object.entries(table) as Array<[Resolution, T]>) {
    const diff = Math.abs(RES_RANK[label] - want);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = value;
    }
  }
  return best;
}

export function aspectNumber(a: AspectRatio | undefined, fallback = 1): number {
  if (!a) return fallback;
  const [w, h] = a.split(":").map(Number);
  return w && h ? w / h : fallback;
}

/**
 * Custom `{width, height}` for `image_size` fields: area of `longEdge²`-ish, matching the
 * aspect, rounded to multiples of `multiple`, longest edge ≤ `maxEdge`.
 */
export function imageSize(c: MapCtx, opts: { base?: number; maxEdge?: number; minEdge?: number; multiple?: number } = {}): { width: number; height: number } {
  const resBase: Partial<Record<Resolution, number>> = { "1k": 1024, "2k": 2048, "4k": 4096, "720p": 1280, "1080p": 1920, "1440p": 2560, "2160p": 3840 };
  const base = opts.base ?? (c.resolution ? resBase[c.resolution] : undefined) ?? 1024;
  const ratio = c.aspectRatio ? aspectNumber(c.aspectRatio) : c.media.sourceSize ? c.media.sourceSize.width / c.media.sourceSize.height : 1;
  const m = opts.multiple ?? 16;
  const maxEdge = opts.maxEdge ?? 4096;
  const minEdge = opts.minEdge ?? 256;
  let width = base * Math.sqrt(ratio);
  let height = base / Math.sqrt(ratio);
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  width *= scale;
  height *= scale;
  const round = (v: number) => clamp(Math.round(v / m) * m, minEdge, maxEdge);
  return { width: round(width), height: round(height) };
}

export function numOutputs(c: MapCtx, max: number): number {
  return clampInt(c.params.numOutputs ?? c.model.defaults?.numOutputs ?? 1, 1, max);
}

/** Native camera parameters for the selected camera preset and family, if any. */
export function nativeCamera(c: MapCtx, family: string): Record<string, unknown> | undefined {
  return nativePresetParams(c.params.cameraMotionId, family);
}

/** First defined value. */
export function first<T>(...values: Array<T | undefined>): T | undefined {
  return values.find((v) => v !== undefined);
}

/** All reference-ish images in priority order, de-duplicated, capped at `max`. */
export function refImages(c: MapCtx, max: number, opts: { includeSource?: boolean; includeFrames?: boolean } = {}): string[] {
  const m = c.media;
  const list = [
    ...(opts.includeSource ? [m.sourceImage] : []),
    ...(opts.includeFrames ? [m.startFrame, ...m.middleFrames, m.endFrame] : []),
    ...m.references,
    ...(m.face ? [m.face] : []),
  ].filter((u): u is string => !!u);
  return [...new Set(list)].slice(0, max);
}

/** Map our quality knob to a low / medium / high enum. */
export function qualityLevel(c: MapCtx, fallback: "low" | "medium" | "high" = "high"): "low" | "medium" | "high" {
  const q = c.params.quality;
  return q === "draft" ? "low" : q === "standard" ? "medium" : q === "high" ? "high" : fallback;
}

/** Text to speak / sing (params.text first, prompt otherwise). */
export function speechText(c: MapCtx): string {
  return need((c.params.text ?? c.prompt ?? "").trim() || undefined, "text to speak");
}

/**
 * Resolve inputs (each distinct asset once), run the route's mapper and finalize the body.
 * Shared by every provider adapter that uses table-driven mappers.
 */
export async function buildMappedRequest(
  req: ProviderRequest,
  mappers: Record<string, Mapper>,
  toUrl: (input: ResolvedInput) => Promise<string>,
  providerLabel: string,
): Promise<{ endpoint: string; body: Record<string, unknown> }> {
  const mapperName = req.route.mapper;
  const mapper = mapperName ? mappers[mapperName] : undefined;
  if (!mapper) throw new ProviderError(`No ${providerLabel} request mapper "${mapperName ?? "(none)"}" for ${req.model.id}`, false);
  const cache = new Map<string, Promise<string>>();
  const media = await collectMedia(req.inputs, (input) => {
    const k = `${input.assetId}:${input.localPath}`;
    let p = cache.get(k);
    if (!p) {
      p = toUrl(input);
      cache.set(k, p);
    }
    return p;
  });
  const c = buildMapCtx(req, media);
  const mapped = mapper(c);
  return { endpoint: mapped.endpoint ?? req.route.endpoint, body: finalizeBody(c, mapped.body, mapped.keep) };
}
