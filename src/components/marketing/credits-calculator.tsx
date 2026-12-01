"use client";
import * as React from "react";
import { Segmented, Slider } from "@/components/ui";
import { cn, formatCredits } from "@/lib/utils";

export interface CalcRate {
  id: string;
  name: string;
  vendor: string;
  /** Credits per unit. */
  per: number;
}

export interface CalcRates {
  video: CalcRate[];
  image: CalcRate[];
  /** Credits per minute of speech (about 1,000 characters). */
  voice: CalcRate | null;
  /** Credits per minute of music. */
  music: CalcRate | null;
}

const PRESETS = [
  { value: "150", label: "Free" },
  { value: "1500", label: "Creator" },
  { value: "5000", label: "Pro" },
  { value: "15000", label: "Studio" },
];

function fmtSeconds(s: number): string {
  if (s < 90) return `${Math.floor(s)} s`;
  const m = Math.floor(s / 60);
  if (m < 120) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 60)} h`;
}

function Row({ name, vendor, value, ratio }: { name: string; vendor: string; value: string; ratio: number }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-3">
      <span className="min-w-0 truncate text-[14px]">
        <span className="font-medium">{name}</span> <span className="text-subtle">{vendor}</span>
      </span>
      <span className="t-data text-[15px] text-fg">{value}</span>
      <span className="col-span-2 h-[3px] overflow-hidden rounded-full bg-surface-2">
        <span className="block h-full origin-left rounded-full bg-fg/70 transition-transform duration-500 ease-[var(--ease-enter)]" style={{ transform: `scaleX(${Math.max(0.01, Math.min(1, ratio))})` }} />
      </span>
    </li>
  );
}

/** "What your credits make": seconds of video, stills, minutes of voice and music, from catalog prices. */
export function CreditsCalculator({ rates }: { rates: CalcRates }) {
  const [credits, setCredits] = React.useState(5_000);
  const preset = PRESETS.find((p) => Number(p.value) === credits)?.value ?? ("" as string);
  const videoSecs = rates.video.map((r) => credits / r.per);
  const maxVideo = Math.max(1, ...videoSecs);
  const images = rates.image.map((r) => Math.floor(credits / r.per));
  const maxImages = Math.max(1, ...images);

  return (
    <div className="grid gap-10 rounded-[10px] border border-border bg-surface p-5 md:p-8 lg:grid-cols-[minmax(0,360px)_1fr] lg:gap-14">
      <div>
        <h3 className="text-[15px] font-semibold">Your credits</h3>
        <p className="t-scope mt-3 text-[64px] tabular-nums" aria-live="polite">
          {formatCredits(credits)}
        </p>
        <Segmented
          className="mt-5 w-full"
          aria-label="Plan allowance"
          value={preset}
          onValueChange={(v) => setCredits(Number(v))}
          options={PRESETS.map((p) => ({ value: p.value, label: p.label }))}
        />
        <label htmlFor="credits-slider" className="sr-only">
          Credits
        </label>
        <Slider id="credits-slider" className="mt-6" min={100} max={20_000} step={100} value={[credits]} onValueChange={(v) => setCredits(v[0] ?? credits)} aria-label="Credits" />
        <p className="mt-6 text-[13px] leading-relaxed text-subtle">
          Prices from the live model catalog at 1080p where offered. Generations on your own provider keys cost no credits.
        </p>
      </div>
      <div className="grid gap-8 md:grid-cols-2">
        <div>
          <h3 className="text-[13px] font-semibold text-subtle">Seconds of video</h3>
          <ul className="mt-1 divide-y divide-border">
            {rates.video.map((r, i) => (
              <Row key={r.id} name={r.name} vendor={r.vendor} value={fmtSeconds(videoSecs[i])} ratio={videoSecs[i] / maxVideo} />
            ))}
          </ul>
        </div>
        <div className="grid content-start gap-8">
          <div>
            <h3 className="text-[13px] font-semibold text-subtle">Images</h3>
            <ul className="mt-1 divide-y divide-border">
              {rates.image.map((r, i) => (
                <Row key={r.id} name={r.name} vendor={r.vendor} value={formatCredits(images[i])} ratio={images[i] / maxImages} />
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-[13px] font-semibold text-subtle">Voice and music</h3>
            <ul className={cn("mt-1 divide-y divide-border")}>
              {rates.voice ? <Row name={rates.voice.name} vendor="speech" value={fmtSeconds((credits / rates.voice.per) * 60)} ratio={1} /> : null}
              {rates.music ? <Row name={rates.music.name} vendor="music" value={fmtSeconds((credits / rates.music.per) * 60)} ratio={Math.min(1, rates.voice ? rates.voice.per / rates.music.per : 1)} /> : null}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
