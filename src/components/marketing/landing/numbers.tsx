"use client";
import * as React from "react";
import { useCountUp, useSeen } from "../hooks";
import type { LandingStats } from "../types";

function Stat({ value, label, note, run, i }: { value: number; label: string; note: string; run: boolean; i: number }) {
  const v = useCountUp(value, run, 1300 + i * 120);
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  return (
    <div className="mk-reveal border-t border-border pt-5" style={{ ["--i" as string]: i }}>
      <p className="t-scope text-[clamp(56px,7vw,112px)] tabular-nums" aria-hidden>
        {mounted ? v : value}
      </p>
      <p className="sr-only">
        {value} {label}
      </p>
      <p className="mt-3 text-[15px] font-semibold" aria-hidden>
        {label}
      </p>
      <p className="mt-1 max-w-[30ch] text-[13.5px] leading-relaxed text-muted">{note}</p>
    </div>
  );
}

/** Counts from the catalog only: nothing here is a marketing estimate. */
export default function Numbers({ stats }: { stats: LandingStats }) {
  const [ref, seen] = useSeen<HTMLDivElement>("0px 0px -20% 0px");
  const items = [
    { value: stats.models, label: "Models", note: "Image, video, voice, music and sound, on one balance." },
    { value: stats.cameraMoves, label: "Camera moves", note: "Dolly, crane, orbit, crash zoom and more, applied in one click." },
    { value: stats.effects, label: "Effects", note: "Transformations and visual effects ready to drop on any shot." },
    { value: stats.templates, label: "Templates", note: "Ready-made formats for ads, shorts, explainers and more." },
    { value: stats.styles, label: "Series styles", note: "Looks that hold across every episode of a series." },
  ];
  return (
    <section aria-labelledby="numbers-title" className="border-t border-border">
      <div className="mx-auto max-w-[1440px] px-4 py-24 md:px-8 md:py-36">
        <h2 id="numbers-title" className="mk-reveal t-scope max-w-[16ch] text-[clamp(36px,4.8vw,72px)]">
          Everything in one studio.
        </h2>
        <div ref={ref} className="mt-14 grid grid-cols-2 gap-x-6 gap-y-12 md:grid-cols-3 lg:grid-cols-5">
          {items.map((it, i) => (
            <Stat key={it.label} {...it} run={seen} i={i} />
          ))}
        </div>
      </div>
    </section>
  );
}
