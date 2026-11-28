"use client";
/**
 * CreateComposer: the full left column of /app/video and /app/image, assembled from the kit
 * (ModelPill, PromptBox, FrameSlot, CameraMoveStrip, EffectPicker/StylePicker, ParamControls,
 * GenerateButton). Tool pages can compose the same pieces differently.
 *
 *   const c = useComposer({ modality: "video" });
 *   <CreateComposer composer={c} onSubmitted={(gens) => setFocus(gens[0].id)} />
 */
import * as React from "react";
import type { AssetDTO, GenerationDTO } from "@/lib/api/types";
import { api } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { Field } from "./fields";
import { FrameSlot, assetThumb } from "./frame-slot";
import { GenerateButton, useGenerate } from "./generate-button";
import { ModelPickerDialog, ModelPill, modelCaption } from "./model-picker";
import { ParamControls } from "./params";
import { CameraMoveStrip, EffectPicker, StylePicker } from "./presets";
import { PromptBox } from "./script-box";
import type { ComposerMode, ComposerState, UseComposer } from "./use-composer";

const MODES: Array<{ value: ComposerMode; label: string }> = [
  { value: "generate", label: "Generate" },
  { value: "extend", label: "Extend" },
  { value: "restyle", label: "Restyle" },
];

/** Mode tabs for the video composer (Generate / Extend / Restyle). */
export function ModeTabs({ value, onChange, className }: { value: ComposerMode; onChange: (m: ComposerMode) => void; className?: string }) {
  return (
    <div role="tablist" aria-label="Mode" className={cn("inline-flex gap-0.5 rounded-[6px] bg-background p-0.5", className)}>
      {MODES.map((m) => (
        <button
          key={m.value}
          type="button"
          role="tab"
          aria-selected={value === m.value}
          onClick={() => onChange(m.value)}
          className={cn(
            "h-7 rounded-[5px] px-2.5 text-[13px] font-[560] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === m.value ? "bg-elevated text-fg" : "text-muted hover:text-fg",
          )}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Build a composer patch from an existing generation (Remix / ?recreate=). Input assets are
 * fetched so the frame slots can show them; missing assets are skipped.
 */
export async function patchFromGeneration(g: GenerationDTO): Promise<Partial<ComposerState>> {
  const p = g.params;
  const mode: ComposerMode = g.kind === "extend-video" ? "extend" : g.kind === "video-to-video" ? "restyle" : "generate";
  const fetchAsset = async (role: string): Promise<AssetDTO | null> => {
    const ref = g.inputs.find((i) => i.role === role);
    if (!ref) return null;
    try {
      return await api.asset(ref.assetId);
    } catch {
      return null;
    }
  };
  const [startFrame, endFrame, sourceVideo] = await Promise.all([fetchAsset("start_frame"), fetchAsset("end_frame"), fetchAsset("source_video")]);
  const refIds = g.inputs.filter((i) => i.role === "reference" || i.role === "source_image").map((i) => i.assetId);
  const references = (await Promise.all(refIds.map((id) => api.asset(id).catch(() => null)))).filter((a): a is AssetDTO => !!a);
  return {
    mode,
    modelId: g.modelId,
    prompt: p.prompt ?? g.prompt ?? "",
    enhance: !!p.enhancePrompt,
    startFrame,
    endFrame,
    sourceVideo,
    references,
    cameraMotionId: p.cameraMotionId ?? null,
    effectId: p.effectId ?? null,
    styleId: p.styleId ?? null,
    durationSec: p.durationSec ?? null,
    aspectRatio: p.aspectRatio ?? null,
    resolution: p.resolution ?? null,
    audio: p.audio ?? true,
    ...(p.numOutputs ? { takes: p.numOutputs } : {}),
  };
}

export interface CreateComposerProps {
  composer: UseComposer;
  onSubmitted?: (gens: GenerationDTO[]) => void;
  /** Page title shown at the top ("Video"). */
  title?: string;
  className?: string;
  /** Render without the sticky footer (inside a sheet the footer is part of the scroll). */
  inSheet?: boolean;
}

export function CreateComposer({ composer: c, onSubmitted, title, className, inSheet }: CreateComposerProps) {
  const s = c.state;
  const video = s.modality === "video";
  const [picker, setPicker] = React.useState(false);
  const promptId = React.useId();
  const go = useGenerate(c, onSubmitted);
  const caption = modelCaption(c.model);
  const still = assetThumb(s.startFrame);
  const maxRefs = Math.max(1, Math.min(3, c.model?.capabilities.maxReferenceImages ?? 1));
  const canEdit = !!c.model && (c.model.kinds.includes("image-edit") || c.model.kinds.includes("image-to-image"));

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid gap-5 px-5 pb-6 pt-4">
          {title || video ? (
            <div className="flex items-center justify-between gap-3">
              {title ? <h1 className="t-title text-[22px] leading-none">{title}</h1> : <span />}
              {video ? <ModeTabs value={s.mode} onChange={c.setMode} /> : null}
            </div>
          ) : null}

          <div className="flex items-center gap-3">
            <ModelPill model={c.model} loading={c.modelsLoading} onClick={() => setPicker(true)} disabled={!c.modeModels.length} />
            <div className="min-w-0 text-xs leading-snug text-subtle">
              {c.modelsError ? (
                <span className="text-danger">Couldn&apos;t load models.</span>
              ) : (
                caption.map((l) => (
                  <span key={l} className="block truncate">
                    {l}
                  </span>
                ))
              )}
            </div>
          </div>

          <Field label={video ? "What happens in the shot" : "Describe the image"} id={promptId} hint="Type @ to cast">
            <PromptBox
              value={s.prompt}
              onChange={(v) => c.set({ prompt: v })}
              onCastChange={c.setCharacterIds}
              enhance={s.enhance}
              onEnhanceChange={(v) => c.set({ enhance: v })}
              labelledBy={promptId}
              placeholder={
                video
                  ? s.mode === "restyle"
                    ? "Describe the new look: materials, light, era."
                    : s.mode === "extend"
                      ? "What happens next (optional)."
                      : "Who is in the shot, what they do, the light and the sound."
                  : "Subject, setting, light, lens. Be specific."
              }
              onSubmitShortcut={() => void go()}
            />
          </Field>

          {video && s.mode === "generate" ? (
            <Field label="Start and end frames" hint="Optional">
              <div className={cn("grid items-center gap-2", c.model?.capabilities.supportsEndFrame ? "grid-cols-[1fr_auto_1fr]" : "grid-cols-2")}>
                <FrameSlot label="Start frame" value={s.startFrame} onChange={(a) => c.set({ startFrame: a })} />
                {c.model?.capabilities.supportsEndFrame ? (
                  <>
                    <span className="t-data text-[11px] text-subtle" aria-hidden>
                      {s.durationSec ? `${s.durationSec} s` : ""}
                    </span>
                    <FrameSlot label="End frame" value={s.endFrame} onChange={(a) => c.set({ endFrame: a })} />
                  </>
                ) : (
                  <p className="text-xs leading-snug text-subtle">{c.model ? `${c.model.name} doesn't take an end frame.` : ""}</p>
                )}
              </div>
            </Field>
          ) : null}

          {video && s.mode !== "generate" ? (
            <Field label={s.mode === "extend" ? "Clip to extend" : "Clip to restyle"}>
              <FrameSlot label="Source clip" accept="video" value={s.sourceVideo} onChange={(a) => c.set({ sourceVideo: a })} hint="Drop a video or pick a take" />
            </Field>
          ) : null}

          {!video && canEdit ? (
            <Field label="References" hint="Optional">
              <div className="grid grid-cols-3 gap-1">
                {Array.from({ length: Math.min(maxRefs, s.references.length + 1) }, (_, i) => (
                  <FrameSlot
                    key={s.references[i]?.id ?? `empty-${i}`}
                    label={`Reference ${i + 1}`}
                    aspect="1 / 1"
                    hint="Drop or paste"
                    value={s.references[i] ?? null}
                    onChange={(a) => {
                      const next = [...s.references];
                      if (a) next[i] = a;
                      else next.splice(i, 1);
                      c.set({ references: next });
                    }}
                  />
                ))}
              </div>
            </Field>
          ) : null}

          {video && s.mode === "generate" && c.model?.capabilities.cameraControl !== "none" ? (
            <CameraMoveStrip value={s.cameraMotionId} onChange={(id) => c.set({ cameraMotionId: id })} still={still} />
          ) : null}

          {video ? <EffectPicker value={s.effectId} onChange={(id) => c.set({ effectId: id })} still={still} /> : <StylePicker value={s.styleId} onChange={(id) => c.set({ styleId: id })} />}

          <ParamControls composer={c} />
        </div>
      </div>
      <div className={cn("border-t border-border bg-surface px-5 pb-4 pt-4", !inSheet && "shrink-0")}>
        <GenerateButton composer={c} onSubmitted={onSubmitted} />
      </div>
      <ModelPickerDialog
        open={picker}
        onOpenChange={setPicker}
        models={c.modeModels}
        value={s.modelId}
        onSelect={c.setModel}
        title={video ? "Choose a video model" : "Choose an image model"}
      />
    </div>
  );
}
