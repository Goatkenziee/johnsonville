"use client";
import * as React from "react";
import { Segmented, Slider } from "@/components/ui";
import { estimateCredits, listModels, type ModelDef } from "@/lib/models";
import { PLANS } from "@/lib/plans";
import { formatCredits } from "@/lib/utils";

function perSecond1080(m: ModelDef): number {
  const kind = m.kinds.includes("text-to-video") ? "text-to-video" : m.kinds.includes("image-to-video") ? "image-to-video" : m.kinds[0];
  const res = m.capabilities.resolutions?.includes("1080p") ? "1080p" : undefined;
  return estimateCredits(m, kind, { durationSec: 10, resolution: res }) / 10;
}

function fmtSeconds(s: number): string {
  if (s < 90) return `${Math.floor(s)} s`;
  const m = Math.floor(s / 60);
  if (m < 120) return `${m} min ${Math.floor(s % 60) ? `${Math.floor(s % 60)} s` : ""}`.trim();
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** "What your credits make": seconds of 1080p video and stills per popular model. */
export function CreditsCalculator() {
  const [credits, setCredits] = React.useState(5_000);
  const { video, image } = React.useMemo(() => {
    const all = listModels();
    const video = all
      .filter((m) => m.modality === "video" && (m.kinds.includes("text-to-video") || m.kinds.includes("image-to-video")))
      .sort((a, b) => b.quality - a.quality || a.name.localeCompare(b.name))
      .slice(0, 6);
    const image = all
      .filter((m) => m.modality === "image" && m.kinds.includes("text-to-image"))
      .sort((a, b) => b.quality - a.quality || a.name.localeCompare(b.name))
      .slice(0, 4);
    return { video, image };
  }, []);
  const planValue = PLANS.find((p) => p.creditsPerMonth === credits)?.id ?? "";

  return (
    <div className="grid gap-8 rounded-2xl border border-border bg-surface p-5 md:p-7 lg:grid-cols-[minmax(0,340px)_1fr] lg:gap-12">
      <div>
        <p className="text-[13px] font-medium text-muted">Credits</p>
        <p className="mt-1 t-data text-[44px] leading-none text-fg" aria-live="polite">
          {formatCredits(credits)}
        </p>
        <Slider
          className="mt-6"
          min={100}
          max={50_000}
          step={100}
          value={[credits]}
          onValueChange={(v) => setCredits(v[0] ?? credits)}
          aria-label="Credits"
        />
        <p className="mt-6 text-[13px] font-medium text-muted">Or pick a plan</p>
        <Segmented
          className="mt-2"
          value={planValue}
          onValueChange={(id) => setCredits(PLANS.find((p) => p.id === id)?.creditsPerMonth ?? credits)}
          options={PLANS.map((p) => ({ value: p.id, label: p.name }))}
          aria-label="Plan"
        />
      </div>
      <div className="grid gap-8 sm:grid-cols-2">
        <div>
          <h3 className="border-b border-border pb-2 text-[13px] font-semibold text-subtle">Seconds of 1080p video</h3>
          <ul>
            {video.map((m) => (
              <li key={m.id} className="flex items-baseline justify-between gap-3 border-b border-border py-2.5 text-[14px]">
                <span className="truncate">{m.name}</span>
                <span className="t-data flex-none text-fg">{fmtSeconds(credits / Math.max(0.01, perSecond1080(m)))}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="border-b border-border pb-2 text-[13px] font-semibold text-subtle">Images</h3>
          <ul>
            {image.map((m) => {
              const per = Math.max(0.01, estimateCredits(m, "text-to-image", { numOutputs: 1 }));
              return (
                <li key={m.id} className="flex items-baseline justify-between gap-3 border-b border-border py-2.5 text-[14px]">
                  <span className="truncate">{m.name}</span>
                  <span className="t-data flex-none text-fg">{formatCredits(Math.floor(credits / per))}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-4 text-[12.5px] leading-relaxed text-subtle">
            At platform prices. Failed takes are free, and anything on your own provider keys costs no credits.
          </p>
        </div>
      </div>
    </div>
  );
}
