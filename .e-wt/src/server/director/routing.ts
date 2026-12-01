import "server-only";
/**
 * Model routing for the Director: shot `needs` x model `strengths`, quality tier, native
 * dialogue, extend support, aspect / duration fit, user overrides (`settings.models`), and
 * only models the user can actually run right now (`selectRoute`: BYOK > platform > mock).
 */
import { getModel, listModels, type ModelDef } from "@/lib/models";
import type { ProductionRow } from "@/server/db/schema";
import { selectRoute } from "@/server/providers/registry";
import type { AspectRatio, TaskKind } from "@/lib/types/generation";
import type { QualityTier, ShotSpec } from "@/lib/director/schema";
import { NARRATOR_KEY } from "@/lib/director/format";
import { getStyle } from "@/lib/director/styles";

export interface ModelChoice {
  model: ModelDef;
  kind: TaskKind;
}

const TIER_WEIGHTS: Record<QualityTier, { quality: number; speed: number }> = {
  draft: { quality: 1, speed: 2 },
  standard: { quality: 2, speed: 1 },
  premium: { quality: 3, speed: 0.4 },
};

/** Per-process availability cache (route resolution touches the credentials table). */
const availabilityCache = new Map<string, { ok: boolean; at: number }>();
const AVAILABILITY_TTL_MS = 30_000;

export async function modelAvailable(userId: string, model: ModelDef, kind: TaskKind): Promise<boolean> {
  const key = `${userId}:${model.id}:${kind}`;
  const hit = availabilityCache.get(key);
  if (hit && Date.now() - hit.at < AVAILABILITY_TTL_MS) return hit.ok;
  let ok = false;
  try {
    ok = !!(await selectRoute(userId, model, kind));
  } catch {
    ok = false;
  }
  availabilityCache.set(key, { ok, at: Date.now() });
  return ok;
}

function supportsAspect(model: ModelDef, aspect: string): boolean {
  const list = model.capabilities.aspectRatios;
  return !list || list.includes(aspect as AspectRatio);
}

/** First of `kinds` (in preference order) the model supports. */
function firstKind(model: ModelDef, kinds: TaskKind[]): TaskKind | null {
  return kinds.find((k) => model.kinds.includes(k)) ?? null;
}

async function overrideChoice(userId: string, modelId: string | undefined, kinds: TaskKind[]): Promise<ModelChoice | null> {
  if (!modelId) return null;
  const model = getModel(modelId);
  if (!model) return null;
  const kind = firstKind(model, kinds);
  if (!kind) return null;
  return (await modelAvailable(userId, model, kind)) ? { model, kind } : null;
}

export interface RankOptions {
  kinds: TaskKind[];
  tier: QualityTier;
  strengths?: string[];
  exclude?: string[];
  aspectRatio?: string;
  durationSec?: number;
  preferNativeDialogue?: boolean;
  /** Extra score for models that also support these kinds (e.g. extend-video). */
  bonusKinds?: TaskKind[];
}

/** Rank candidate models for a task; best first. Only models the user can run. */
export async function rankModels(userId: string, opts: RankOptions): Promise<ModelChoice[]> {
  const w = TIER_WEIGHTS[opts.tier] ?? TIER_WEIGHTS.standard;
  const scored: Array<ModelChoice & { score: number }> = [];
  for (const model of listModels()) {
    if (opts.exclude?.includes(model.id)) continue;
    const kind = firstKind(model, opts.kinds);
    if (!kind) continue;
    if (opts.aspectRatio && model.modality !== "audio" && !supportsAspect(model, opts.aspectRatio)) continue;
    let score = model.quality * w.quality + model.speed * w.speed;
    // Earlier kinds in the preference list are better fits (image-to-video over text-to-video).
    score -= opts.kinds.indexOf(kind) * 1.5;
    const strengths = new Set<string>(model.strengths ?? []);
    for (const s of opts.strengths ?? []) if (strengths.has(s)) score += 2.5;
    if (opts.preferNativeDialogue && model.capabilities.nativeDialogue) score += 4;
    for (const k of opts.bonusKinds ?? []) if (model.kinds.includes(k)) score += 1.5;
    const maxDur = model.capabilities.maxDurationSec ?? (model.capabilities.durations ? Math.max(...model.capabilities.durations) : undefined);
    if (opts.durationSec && maxDur && maxDur < opts.durationSec) score -= 3;
    scored.push({ model, kind, score });
  }
  scored.sort((a, b) => b.score - a.score || b.model.quality - a.model.quality);
  const out: ModelChoice[] = [];
  for (const c of scored) {
    if (await modelAvailable(userId, c.model, c.kind)) out.push({ model: c.model, kind: c.kind });
  }
  return out;
}

/** Video model + task kind for a shot. */
export async function routeVideo(
  prod: Pick<ProductionRow, "userId" | "qualityTier" | "aspectRatio" | "settings">,
  spec: ShotSpec,
  opts: { hasKeyframe: boolean; hasReferences: boolean; extendFromPrevious: boolean; exclude?: string[]; preferModelId?: string | null },
): Promise<ModelChoice[]> {
  const kinds: TaskKind[] = [];
  if (opts.extendFromPrevious) kinds.push("extend-video");
  if (opts.hasKeyframe) kinds.push("image-to-video");
  if (opts.hasReferences) kinds.push("reference-to-video");
  kinds.push("text-to-video");
  if (opts.hasKeyframe) kinds.push("frames-to-video");

  const dialogue = spec.dialogue.length > 0 && !spec.dialogue.some((d) => d.characterKey === NARRATOR_KEY) && prod.settings.audio.dialogue;
  const pinned: ModelChoice[] = [];
  const styleVideo = getStyle(prod.settings.styleId)?.recommendedModels.video ?? undefined;
  for (const id of [opts.preferModelId ?? undefined, dialogue ? prod.settings.models.videoDialogue : undefined, prod.settings.models.video, styleVideo]) {
    if (!id || opts.exclude?.includes(id)) continue;
    const c = await overrideChoice(prod.userId, id, kinds);
    if (c && !pinned.some((p) => p.model.id === c.model.id)) pinned.push(c);
  }
  const ranked = await rankModels(prod.userId, {
    kinds,
    tier: prod.qualityTier,
    strengths: spec.needs,
    exclude: opts.exclude,
    aspectRatio: prod.aspectRatio,
    durationSec: spec.durationSec,
    preferNativeDialogue: dialogue,
    bonusKinds: spec.continuity.fromPreviousShot ? ["extend-video"] : undefined,
  });
  return [...pinned, ...ranked.filter((r) => !pinned.some((p) => p.model.id === r.model.id))];
}

/** Image model for character sheets / location plates / keyframes. */
export async function routeImage(
  prod: Pick<ProductionRow, "userId" | "qualityTier" | "aspectRatio" | "settings">,
  opts: { withReferences: boolean; exclude?: string[]; aspectRatio?: string },
): Promise<ModelChoice[]> {
  const kinds: TaskKind[] = opts.withReferences ? ["image-edit", "image-to-image", "text-to-image"] : ["text-to-image", "image-edit"];
  const pinned =
    (await overrideChoice(prod.userId, prod.settings.models.image, kinds)) ??
    (await overrideChoice(prod.userId, getStyle(prod.settings.styleId)?.recommendedModels.image, kinds));
  const ranked = await rankModels(prod.userId, {
    kinds,
    tier: prod.qualityTier,
    strengths: ["consistency", "character", "photoreal"],
    exclude: opts.exclude,
    aspectRatio: opts.aspectRatio ?? prod.aspectRatio,
  });
  const list = pinned && !opts.exclude?.includes(pinned.model.id) ? [pinned, ...ranked.filter((r) => r.model.id !== pinned.model.id)] : ranked;
  // text-to-image models can't take references: keep them as last resort only.
  return list;
}

/**
 * Does this model really speak the dialogue? Native-dialogue models served by the offline
 * mock provider render silent footage, so the TTS + lipsync path is used instead.
 */
export async function speaksNatively(userId: string, model: ModelDef, kind: TaskKind): Promise<boolean> {
  if (!model.capabilities.nativeDialogue) return false;
  const route = await selectRoute(userId, model, kind).catch(() => null);
  return !!route && route.adapter.info.id !== "mock";
}

export type AudioRole = "tts" | "music" | "sfx" | "lipsync";
const AUDIO_KINDS: Record<AudioRole, TaskKind[]> = {
  tts: ["text-to-speech"],
  music: ["music"],
  sfx: ["sound-effect", "video-to-audio"],
  lipsync: ["lipsync"],
};
const AUDIO_DEFAULTS: Record<AudioRole, string> = {
  tts: "elevenlabs-tts",
  music: "elevenlabs-music",
  sfx: "elevenlabs-sfx",
  lipsync: "sync-lipsync-3",
};

/** Audio / post model: settings override > the canonical default > best available. */
export async function routeAudio(
  prod: Pick<ProductionRow, "userId" | "qualityTier" | "settings">,
  role: AudioRole,
  opts: { exclude?: string[] } = {},
): Promise<ModelChoice | null> {
  const kinds = AUDIO_KINDS[role];
  const override = prod.settings.models[role];
  for (const id of [override, AUDIO_DEFAULTS[role]]) {
    if (!id || opts.exclude?.includes(id)) continue;
    const c = await overrideChoice(prod.userId, id, kinds);
    if (c) return c;
  }
  const ranked = await rankModels(prod.userId, { kinds, tier: prod.qualityTier, exclude: opts.exclude });
  return ranked[0] ?? null;
}
