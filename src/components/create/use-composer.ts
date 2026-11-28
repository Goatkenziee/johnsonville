"use client";
/**
 * useComposer: the state machine behind every "shot setup" composer (image, video and the
 * tool pages UI-D builds on top of this kit).
 *
 * It owns the user's choices (model, prompt, frames, move, params), derives the TaskKind the
 * backend needs from the mode + inputs + model, validates, and builds/submits the
 * `CreateGenerationInput` bodies. Video shoots one generation per take; images use `numOutputs`.
 *
 *   const c = useComposer({ modality: "video" });
 *   <ModelPill model={c.model} onClick={...} />
 *   <ShootButton composer={c} onShot={(gens) => ...} />
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, qk } from "@/lib/api/client";
import type { AssetDTO, GenerationDTO, ModelSummaryDTO } from "@/lib/api/types";
import type { AspectRatio, CreateGenerationInput, GenerationParams, InputRef, Resolution, TaskKind } from "@/lib/types/generation";

export type CreateModality = "image" | "video";
/** Video composer modes (tabs): Generate = text/image/frames-to-video, Extend = extend-video, Restyle = video-to-video. */
export type ComposerMode = "generate" | "extend" | "restyle";

export const PROMPT_LIMIT = 2000;

export interface ComposerState {
  modality: CreateModality;
  mode: ComposerMode;
  modelId: string | null;
  prompt: string;
  /** "Rewrite: Precise" — let the LLM tighten the prompt before shooting (params.enhancePrompt). */
  enhance: boolean;
  startFrame: AssetDTO | null;
  endFrame: AssetDTO | null;
  /** Source clip for Extend / Restyle. */
  sourceVideo: AssetDTO | null;
  /** Reference images for image editing (image composer). */
  references: AssetDTO[];
  cameraMotionId: string | null;
  effectId: string | null;
  styleId: string | null;
  durationSec: number | null;
  aspectRatio: AspectRatio | null;
  resolution: Resolution | null;
  takes: number;
  audio: boolean;
  projectId: string | null;
}

export interface ComposerInit extends Partial<ComposerState> {
  modality: CreateModality;
}

/** Kinds each mode can produce, in order of preference. */
const MODE_KINDS: Record<CreateModality, Record<ComposerMode, TaskKind[]>> = {
  video: {
    generate: ["text-to-video", "image-to-video", "frames-to-video", "reference-to-video"],
    extend: ["extend-video"],
    restyle: ["video-to-video"],
  },
  image: {
    generate: ["text-to-image", "image-to-image", "image-edit"],
    extend: ["outpaint"],
    restyle: ["image-to-image", "image-edit"],
  },
};

/** Models the picker should list for a modality + mode. */
export function modelFitsMode(m: ModelSummaryDTO, modality: CreateModality, mode: ComposerMode): boolean {
  if (m.hidden) return false;
  if (m.modality !== modality) return false;
  return MODE_KINDS[modality][mode].some((k) => m.kinds.includes(k));
}

/** Resolve which TaskKind the current inputs ask for (null when the model can't do it). */
export function deriveKind(s: ComposerState, model: ModelSummaryDTO | null): TaskKind | null {
  if (!model) return null;
  const has = (k: TaskKind) => model.kinds.includes(k);
  if (s.modality === "video") {
    if (s.mode === "extend") return has("extend-video") ? "extend-video" : null;
    if (s.mode === "restyle") return has("video-to-video") ? "video-to-video" : null;
    if (s.startFrame && s.endFrame) {
      if (has("frames-to-video")) return "frames-to-video";
      return has("image-to-video") ? "image-to-video" : null;
    }
    if (s.startFrame) return has("image-to-video") ? "image-to-video" : has("frames-to-video") ? "frames-to-video" : null;
    if (has("text-to-video")) return "text-to-video";
    return null;
  }
  if (s.references.length) {
    if (has("image-edit")) return "image-edit";
    if (has("image-to-image")) return "image-to-image";
    return null;
  }
  return has("text-to-image") ? "text-to-image" : null;
}

/** Credits per unit for display before the estimate arrives. */
export function unitPrice(model: ModelSummaryDTO, resolution?: Resolution | null): number {
  const p = model.pricing;
  return (resolution && p.byResolution?.[resolution]) || p.credits;
}

export function unitLabel(unit: ModelSummaryDTO["pricing"]["unit"]): string {
  switch (unit) {
    case "second":
      return "a second";
    case "image":
      return "an image";
    case "1k_chars":
      return "per 1k characters";
    case "minute":
      return "a minute";
    default:
      return "a take";
  }
}

/** Pick the value from `options` closest to `want` (numbers) or keep it when allowed. */
function closest(options: number[], want: number | null | undefined): number | null {
  if (!options.length) return want ?? null;
  if (want == null) return options[0]!;
  return options.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
}

/** Clamp the params to what `model` supports (called whenever the model changes). */
export function fitToModel(s: ComposerState, model: ModelSummaryDTO): ComposerState {
  const c = model.capabilities;
  const d = model.defaults ?? {};
  const next = { ...s, modelId: model.id };
  if (s.modality === "video") {
    const durations = c.durations ?? [];
    next.durationSec = durations.length
      ? closest(durations, s.durationSec ?? d.durationSec ?? null)
      : Math.min(s.durationSec ?? d.durationSec ?? 5, c.maxDurationSec ?? 10);
    next.audio = c.nativeAudio ? s.audio : false;
    if (!c.supportsEndFrame) next.endFrame = null;
  }
  const aspects = c.aspectRatios ?? [];
  if (aspects.length && (!s.aspectRatio || !aspects.includes(s.aspectRatio))) next.aspectRatio = d.aspectRatio && aspects.includes(d.aspectRatio) ? d.aspectRatio : aspects[0]!;
  if (!aspects.length && !s.aspectRatio) next.aspectRatio = d.aspectRatio ?? null;
  const res = c.resolutions ?? [];
  if (res.length && (!s.resolution || !res.includes(s.resolution))) next.resolution = d.resolution && res.includes(d.resolution) ? d.resolution : res[0]!;
  if (!res.length) next.resolution = null;
  if (s.modality === "image") {
    const max = c.maxOutputs ?? 4;
    next.takes = Math.min(s.takes, max);
  }
  return next;
}

export function defaultState(init: ComposerInit): ComposerState {
  return {
    mode: "generate",
    modelId: null,
    prompt: "",
    enhance: false,
    startFrame: null,
    endFrame: null,
    sourceVideo: null,
    references: [],
    cameraMotionId: null,
    effectId: null,
    styleId: null,
    durationSec: null,
    aspectRatio: null,
    resolution: null,
    takes: init.modality === "video" ? 2 : 4,
    audio: true,
    projectId: null,
    ...init,
  };
}

/** Rough wall-clock time for a shoot, worded for the footer. */
export function etaText(model: ModelSummaryDTO | null, s: ComposerState, offline: boolean): string {
  if (!model) return "";
  if (offline) return "Under a minute";
  const slow = 6 - Math.max(1, Math.min(5, model.speed));
  const secs = s.modality === "video" ? 40 + (s.durationSec ?? 5) * 6 * slow : 8 * slow;
  if (secs < 60) return "Under a minute";
  const mins = Math.round(secs / 60);
  return mins <= 1 ? "About a minute" : `About ${mins} minutes`;
}

export interface UseComposer {
  state: ComposerState;
  set: (patch: Partial<ComposerState>) => void;
  /** Replace the whole state (e.g. Remix) — the model is re-fitted. */
  load: (patch: Partial<ComposerState>) => void;
  setModel: (id: string) => void;
  setMode: (mode: ComposerMode) => void;
  models: ModelSummaryDTO[];
  modelsLoading: boolean;
  modelsError: unknown;
  /** Models valid for the current mode. */
  modeModels: ModelSummaryDTO[];
  model: ModelSummaryDTO | null;
  kind: TaskKind | null;
  /** Mentioned cast (character ids), maintained by ScriptBox. */
  characterIds: string[];
  setCharacterIds: (ids: string[]) => void;
  /** Why Shoot is disabled (null = ready). */
  invalidReason: string | null;
  params: GenerationParams;
  inputs: InputRef[];
  /** Bodies POSTed on submit (one per take for video). */
  buildRequests: () => CreateGenerationInput[];
  submit: () => Promise<GenerationDTO[]>;
  submitting: boolean;
}

export function useComposer(init: ComposerInit): UseComposer {
  const qc = useQueryClient();
  const [state, setState] = React.useState<ComposerState>(() => defaultState(init));
  const [characterIds, setCharacterIds] = React.useState<string[]>([]);
  const [submitting, setSubmitting] = React.useState(false);

  const modelsQ = useQuery({
    queryKey: qk.models({ modality: init.modality }),
    queryFn: () => api.models({ modality: init.modality }),
    staleTime: 5 * 60_000,
  });
  const models = React.useMemo(() => (modelsQ.data ?? []).filter((m) => !m.hidden), [modelsQ.data]);
  const modeModels = React.useMemo(
    () => models.filter((m) => modelFitsMode(m, state.modality, state.mode)),
    [models, state.modality, state.mode],
  );
  const model = React.useMemo(() => models.find((m) => m.id === state.modelId) ?? null, [models, state.modelId]);

  // Pick (or repair) the model once the catalog arrives or the mode changes
  // (adjusting state during render: converges in one extra render, no effect cascade).
  if (modeModels.length) {
    const current = modeModels.find((m) => m.id === state.modelId);
    if (!current) {
      const best = [...modeModels].sort((a, b) => b.quality - a.quality || b.speed - a.speed)[0]!;
      setState(fitToModel(state, best));
    } else if (state.durationSec == null && state.modality === "video") {
      setState(fitToModel(state, current));
    }
  }

  const set = React.useCallback((patch: Partial<ComposerState>) => setState((s) => ({ ...s, ...patch })), []);
  const load = React.useCallback(
    (patch: Partial<ComposerState>) =>
      setState((s) => {
        const next = { ...s, ...patch };
        const m = models.find((x) => x.id === next.modelId);
        return m ? fitToModel(next, m) : next;
      }),
    [models],
  );
  const setModel = React.useCallback(
    (id: string) => {
      const m = models.find((x) => x.id === id);
      if (m) setState((s) => fitToModel(s, m));
    },
    [models],
  );
  const setMode = React.useCallback((mode: ComposerMode) => setState((s) => ({ ...s, mode })), []);

  const kind = deriveKind(state, model);

  const params = React.useMemo<GenerationParams>(() => {
    const p: GenerationParams = {};
    if (state.prompt.trim()) p.prompt = state.prompt.trim();
    if (state.enhance) p.enhancePrompt = true;
    if (state.aspectRatio && state.mode !== "extend") p.aspectRatio = state.aspectRatio;
    if (state.resolution) p.resolution = state.resolution;
    if (characterIds.length) p.characterIds = characterIds;
    if (state.modality === "video") {
      if (state.durationSec) p.durationSec = state.durationSec;
      if (model?.capabilities.nativeAudio) p.audio = state.audio;
      if (state.cameraMotionId) p.cameraMotionId = state.cameraMotionId;
      if (state.effectId) p.effectId = state.effectId;
    } else {
      p.numOutputs = state.takes;
      if (state.styleId) p.styleId = state.styleId;
    }
    return p;
  }, [state, characterIds, model]);

  const inputs = React.useMemo<InputRef[]>(() => {
    const r: InputRef[] = [];
    if (state.modality === "video") {
      if (state.mode === "generate") {
        if (state.startFrame) r.push({ role: "start_frame", assetId: state.startFrame.id });
        if (state.endFrame && kind === "frames-to-video") r.push({ role: "end_frame", assetId: state.endFrame.id });
      } else if (state.sourceVideo) {
        r.push({ role: "source_video", assetId: state.sourceVideo.id });
      }
    } else {
      for (const a of state.references) r.push({ role: kind === "image-edit" ? "source_image" : "reference", assetId: a.id });
    }
    return r;
  }, [state, kind]);

  const invalidReason = React.useMemo(() => {
    if (modelsQ.isLoading) return "Loading models";
    if (!model) return modeModels.length ? "Pick a model" : "No model can do this yet";
    if (!model.available) return `${model.name} isn't available right now`;
    if (state.prompt.length > PROMPT_LIMIT) return `Shorten the description to ${PROMPT_LIMIT.toLocaleString("en-US")} characters`;
    if (state.modality === "video" && state.mode !== "generate" && !state.sourceVideo)
      return state.mode === "extend" ? "Add the clip to extend" : "Add the clip to restyle";
    if (!kind) {
      if (state.modality === "video" && state.mode === "generate" && !state.startFrame) return `${model.name} needs a start frame`;
      return `${model.name} can't do this. Pick another model`;
    }
    const needsPrompt = kind === "text-to-video" || kind === "text-to-image" || kind === "video-to-video" || kind === "image-edit";
    if (needsPrompt && !state.prompt.trim()) return state.modality === "video" ? "Describe what happens in the shot" : "Describe the image";
    return null;
  }, [modelsQ.isLoading, model, modeModels.length, state, kind]);

  const buildRequests = React.useCallback((): CreateGenerationInput[] => {
    if (!model || !kind) return [];
    const batch = Math.random().toString(36).slice(2, 10);
    const base = {
      kind,
      modelId: model.id,
      params,
      inputs,
      ...(state.projectId ? { projectId: state.projectId } : {}),
    };
    if (state.modality === "video")
      return Array.from({ length: state.takes }, (_, i) => ({ ...base, idempotencyKey: `shoot-${batch}-${i + 1}` }));
    return [{ ...base, idempotencyKey: `shoot-${batch}` }];
  }, [model, kind, params, inputs, state.projectId, state.modality, state.takes]);

  const submit = React.useCallback(async () => {
    const bodies = buildRequests();
    if (!bodies.length) return [];
    setSubmitting(true);
    try {
      // Sequential keeps take order == creation order (the takes column groups by time).
      const out: GenerationDTO[] = [];
      for (const b of bodies) out.push(await api.createGeneration(b));
      await qc.invalidateQueries({ queryKey: ["generations"] });
      void qc.invalidateQueries({ queryKey: qk.me });
      return out;
    } finally {
      setSubmitting(false);
    }
  }, [buildRequests, qc]);

  return {
    state,
    set,
    load,
    setModel,
    setMode,
    models,
    modelsLoading: modelsQ.isLoading,
    modelsError: modelsQ.error,
    modeModels,
    model,
    kind,
    characterIds,
    setCharacterIds,
    invalidReason,
    params,
    inputs,
    buildRequests,
    submit,
    submitting,
  };
}
