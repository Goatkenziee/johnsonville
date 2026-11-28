"use client";
/**
 * ParamControls: length / frame (aspect) / takes / quality (resolution) / native sound.
 * Every option list comes from the selected model's capabilities, so the controls never offer
 * something the model can't do. Pass `only` to render a subset (tool pages).
 *
 *   <ParamControls composer={c} />
 *   <ParamControls composer={c} only={["aspect", "takes"]} />
 */
import * as React from "react";
import { Switch } from "@/components/ui";
import type { AspectRatio, Resolution } from "@/lib/types/generation";
import { cn } from "@/lib/utils";
import { AspectGlyph, Field, Seg } from "./fields";
import type { UseComposer } from "./use-composer";

export type ParamKey = "length" | "aspect" | "takes" | "quality" | "sound";

const ASPECT_ORDER: AspectRatio[] = ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4", "4:5", "2:3", "3:2", "5:4"];

const RES_LABEL: Partial<Record<Resolution, string>> = { "2160p": "4K", "4k": "4K", "2k": "2K", "1k": "1K", "1440p": "1440p" };

export function resolutionLabel(r: Resolution): string {
  return RES_LABEL[r] ?? r;
}

/** Durations the length control offers for a model. */
export function lengthOptions(c: { durations?: number[]; maxDurationSec?: number }, current?: number | null): number[] {
  if (c.durations?.length) {
    const preferred = [5, 10, 8, 15, 4, 6, 3, 12, 20];
    const pick = preferred.filter((d) => c.durations!.includes(d)).slice(0, 4);
    for (const d of c.durations) if (pick.length < 4 && !pick.includes(d)) pick.push(d);
    if (current && c.durations.includes(current) && !pick.includes(current)) pick[pick.length - 1] = current;
    return pick.sort((a, b) => a - b);
  }
  const max = c.maxDurationSec ?? 10;
  return [3, 5, 8, 10, 15, 20].filter((d) => d <= max).slice(0, 4);
}

export function ParamControls({ composer, only, className }: { composer: UseComposer; only?: ParamKey[]; className?: string }) {
  const { state: s, model, set } = composer;
  const show = (k: ParamKey) => !only || only.includes(k);
  const caps = model?.capabilities ?? {};
  const video = s.modality === "video";
  const ids = { len: React.useId(), asp: React.useId(), tk: React.useId(), q: React.useId(), snd: React.useId() };

  const durations = video ? lengthOptions(caps, s.durationSec) : [];
  const aspects = React.useMemo(() => {
    const all = caps.aspectRatios?.length ? caps.aspectRatios : (["16:9", "9:16", "1:1"] as AspectRatio[]);
    const ordered = ASPECT_ORDER.filter((a) => all.includes(a)).slice(0, 4);
    if (s.aspectRatio && all.includes(s.aspectRatio) && !ordered.includes(s.aspectRatio)) ordered[ordered.length - 1] = s.aspectRatio;
    return ordered;
  }, [caps.aspectRatios, s.aspectRatio]);
  const resolutions = (caps.resolutions ?? []).slice(-3);
  const maxTakes = video ? 4 : Math.min(caps.maxOutputs ?? 4, 4);
  const takes = Array.from({ length: maxTakes }, (_, i) => i + 1);
  const extend = video && s.mode === "extend";

  return (
    <div className={cn("grid grid-cols-2 gap-x-3 gap-y-4", className)}>
      {video && show("length") && durations.length ? (
        <Field label="Length" id={ids.len}>
          <Seg
            aria-labelledby={ids.len}
            className="w-full"
            value={s.durationSec}
            onChange={(v) => set({ durationSec: v })}
            options={durations.map((d) => ({ value: d, label: <span className="t-data">{d} s</span>, ariaLabel: `${d} seconds` }))}
          />
        </Field>
      ) : null}
      {show("aspect") && !extend && aspects.length > 1 ? (
        <Field label="Frame" id={ids.asp}>
          <Seg
            aria-labelledby={ids.asp}
            className="w-full"
            value={s.aspectRatio}
            onChange={(v) => set({ aspectRatio: v })}
            options={aspects.map((a) => ({ value: a, label: <AspectGlyph ratio={a} max={16} />, ariaLabel: a, title: a }))}
          />
        </Field>
      ) : null}
      {show("takes") && takes.length > 1 ? (
        <Field label={video ? "Takes" : "Images"} id={ids.tk}>
          <Seg
            aria-labelledby={ids.tk}
            className="w-full"
            value={s.takes}
            onChange={(v) => set({ takes: v })}
            options={takes.map((n) => ({ value: n, label: <span className="t-data">{n}</span> }))}
          />
        </Field>
      ) : null}
      {show("quality") && resolutions.length > 1 ? (
        <Field label="Quality" id={ids.q}>
          <Seg
            aria-labelledby={ids.q}
            className="w-full"
            value={s.resolution}
            onChange={(v) => set({ resolution: v })}
            options={resolutions.map((r) => ({ value: r, label: <span className="t-data">{resolutionLabel(r)}</span> }))}
          />
        </Field>
      ) : null}
      {video && show("sound") && caps.nativeAudio ? (
        <div className="col-span-2 flex items-center justify-between gap-4">
          <div>
            <label htmlFor={ids.snd} className="text-[12.5px] font-semibold text-fg">
              Native sound
            </label>
            <p className="text-xs text-subtle">{caps.nativeDialogue ? "Dialogue, ambience and effects" : "Ambience and effects"}</p>
          </div>
          <Switch id={ids.snd} checked={s.audio} onCheckedChange={(v) => set({ audio: v })} />
        </div>
      ) : null}
    </div>
  );
}
