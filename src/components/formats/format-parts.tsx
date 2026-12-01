"use client";
import * as React from "react";
import Link from "next/link";
import { Clapperboard, Loader2, TriangleAlert } from "lucide-react";
import type { FormatDTO } from "@/lib/api/types";
import type { FormatBeat, FormatPlatform } from "@/lib/director/format";
import { cn } from "@/lib/utils";

export const PLATFORM_LABEL: Record<FormatPlatform, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  upload: "Uploaded clip",
  other: "Link",
};

export function fmtSec(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}m ${String(r).padStart(2, "0")}s` : `${m}m`;
}

export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Source label for a format: starter library, platform, or notes only. */
export function sourceLabel(f: FormatDTO): string {
  if (f.builtin) return "Starter format";
  if (f.sourcePlatform === "youtube" || f.sourcePlatform === "tiktok") return `From ${PLATFORM_LABEL[f.sourcePlatform]}`;
  if (f.sourcePlatform === "upload") return "From an uploaded clip";
  return f.sourceUrl ? "From a link" : "From your notes";
}

const SEGMENT_TONES = ["bg-fg/90", "bg-fg/60", "bg-fg/75", "bg-fg/45", "bg-fg/85", "bg-fg/55"];

/** Proportional beat bar. Each segment is a beat; selection uses Daylight. */
export function BeatStrip({
  beats,
  selected,
  onSelect,
  className,
  compact,
}: {
  beats: FormatBeat[];
  selected?: number | null;
  onSelect?: (i: number) => void;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div className={cn("flex w-full gap-[2px]", compact ? "h-1.5" : "h-9", className)} role={onSelect ? "tablist" : "img"} aria-label="Episode structure by beat">
      {beats.map((b, i) => {
        const w = Math.max(2, b.endPct - b.startPct);
        const base = cn(
          "min-w-[3px] overflow-hidden rounded-[3px] text-left transition-colors",
          selected === i ? "bg-ring" : SEGMENT_TONES[i % SEGMENT_TONES.length],
        );
        const label = !compact ? <span className="block truncate px-2 text-[11.5px] font-medium leading-9 text-background">{b.name}</span> : null;
        return onSelect ? (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={selected === i}
            title={`${b.name}, ${Math.round(b.startPct)} to ${Math.round(b.endPct)} percent`}
            onClick={() => onSelect(i)}
            style={{ flex: `${w} 1 0` }}
            className={cn(base, "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background hover:opacity-90")}
          >
            {label}
          </button>
        ) : (
          <div key={i} style={{ flex: `${w} 1 0` }} className={base} title={b.name} />
        );
      })}
    </div>
  );
}

/** Format card: real media when we have it, otherwise a typographic card. */
export function FormatCard({ f, media }: { f: FormatDTO; media?: string | null }) {
  const spec = f.spec;
  const [broken, setBroken] = React.useState(false);
  const image = broken ? null : (media ?? f.thumbnailUrl ?? f.sourceMeta.thumbnailUrl ?? null);
  const analyzing = f.status === "analyzing";
  const failed = f.status === "failed";
  return (
    <Link
      href={`/app/formats/${encodeURIComponent(f.id)}`}
      className="group flex h-full flex-col overflow-hidden rounded-[6px] border border-border bg-surface outline-none transition-colors hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="relative aspect-[16/10] overflow-hidden border-b border-border bg-background">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" loading="lazy" onError={() => setBroken(true)} className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />
        ) : (
          <div className="absolute inset-0 flex flex-col justify-between p-3.5">
            <p className="line-clamp-2 text-[11.5px] leading-snug text-subtle">{spec?.loglinePattern ?? f.description ?? "Learning this format"}</p>
            <p className="t-title line-clamp-2 text-[22px] leading-[1.05] text-fg">{f.name}</p>
          </div>
        )}
        {analyzing ? (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-[3px] bg-black/75 px-1.5 py-0.5 text-[11.5px] font-semibold">
            <Loader2 className="size-3 animate-spin" aria-hidden /> Analyzing
          </span>
        ) : failed ? (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-[3px] bg-black/75 px-1.5 py-0.5 text-[11.5px] font-semibold text-danger">
            <TriangleAlert className="size-3" aria-hidden /> Failed
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-2.5 p-3">
        <div className="min-w-0">
          {image ? <p className="truncate text-[14px] font-semibold">{f.name}</p> : <p className="truncate text-[14px] font-semibold text-muted">{spec?.genre ?? sourceLabel(f)}</p>}
          <p className="mt-0.5 truncate text-[12.5px] text-muted">
            {spec ? `${spec.genre}, ${fmtSec(spec.length.typicalSec)}, ${spec.aspectRatio}` : failed ? (f.error ?? "Could not learn this format") : "Learning the structure, pacing and look"}
          </p>
        </div>
        {spec ? <BeatStrip beats={spec.structure.beats} compact /> : <div className="h-1.5 rounded-[3px] bg-surface-2" />}
        <p className="mt-auto flex items-center justify-between text-[12px] text-subtle">
          <span>{sourceLabel(f)}</span>
          {f.usesCount > 0 ? <span className="t-data">{f.usesCount} {f.usesCount === 1 ? "production" : "productions"}</span> : null}
        </p>
      </div>
    </Link>
  );
}

export function CardSkeletons({ n = 6 }: { n?: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-[6px] border border-border bg-surface">
          <div className="aspect-[16/10] animate-pulse bg-surface-2" />
          <div className="space-y-2 p-3">
            <div className="h-4 w-2/3 animate-pulse rounded-[3px] bg-surface-2" />
            <div className="h-3 w-full animate-pulse rounded-[3px] bg-surface-2" />
          </div>
        </div>
      ))}
    </>
  );
}

export function EmptyIcon() {
  return <Clapperboard className="size-5 text-subtle" strokeWidth={1.6} aria-hidden />;
}
