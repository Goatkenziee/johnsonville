"use client";
import * as React from "react";
import Link from "next/link";
import { Clapperboard } from "lucide-react";
import type { ProductionSummaryDTO } from "@/lib/api/types";
import { cn, formatCredits, relativeTime } from "@/lib/utils";
import { FORMAT_LABEL, MODE_LABEL, STATUS_LABEL, TONE_DOT, TONE_TEXT, coverOf, isOnAir } from "./labels";

/** Poster tile for a production: cover (or latest shot) media, status, episodes, tally, budget. */
export function ProductionTile({ p, href, variant = "studio" }: { p: ProductionSummaryDTO; href?: string; variant?: "studio" | "watch" }) {
  const { image, video } = coverOf(p);
  const status = STATUS_LABEL[p.status];
  const onAir = isOnAir(p);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const budgetPct = p.budgetCredits ? Math.min(1, p.spentCredits / p.budgetCredits) : null;
  const episodes =
    p.mode === "one_shot"
      ? p.publishedEpisodes > 0
        ? "Finished film"
        : "One film"
      : `${p.publishedEpisodes} ${p.publishedEpisodes === 1 ? "episode" : "episodes"} aired`;

  return (
    <Link
      href={href ?? `/app/director/${p.id}`}
      className="group block rounded-[6px] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      onMouseEnter={() => void videoRef.current?.play().catch(() => {})}
      onMouseLeave={() => videoRef.current?.pause()}
    >
      <div className="relative aspect-video overflow-hidden rounded-[6px] border border-border bg-surface">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" loading="lazy" className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-[1.015]" />
        ) : (
          <div className="absolute inset-0 grid place-items-center text-subtle">
            <div className="flex flex-col items-center gap-2 text-xs">
              <Clapperboard className="size-5" strokeWidth={1.6} aria-hidden />
              {status.tone === "run" ? status.label : "No picture yet"}
            </div>
          </div>
        )}
        {video ? (
          <video ref={videoRef} src={video} muted loop playsInline preload="none" className="absolute inset-0 size-full object-cover opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
        ) : null}
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/60 to-transparent p-2.5 text-[11.5px] font-semibold">
          {onAir ? (
            <span className="inline-flex items-center gap-1.5 rounded-[3px] bg-black/70 px-1.5 py-0.5 text-fg">
              <span className="tally-dot is-live size-1.5" aria-hidden />
              On air
            </span>
          ) : null}
          {variant === "studio" && p.pendingApproval ? (
            <span className="rounded-[3px] bg-grade px-1.5 py-0.5 text-grade-fg">Needs you</span>
          ) : null}
        </div>
        {variant === "studio" && budgetPct !== null ? (
          <div className="absolute inset-x-0 bottom-0 h-[3px] bg-black/60" title={`${formatCredits(p.spentCredits)} of ${formatCredits(p.budgetCredits ?? 0)} credits`}>
            <div className={cn("h-full", budgetPct >= 0.9 ? "bg-danger" : "bg-fg/80")} style={{ width: `${budgetPct * 100}%` }} />
          </div>
        ) : null}
      </div>
      <div className="px-0.5 pb-1 pt-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="truncate text-[14px] font-semibold text-fg">{p.title || "Untitled production"}</h3>
          {variant === "studio" ? (
            <span className="t-data flex-none text-xs text-subtle">
              {formatCredits(p.spentCredits)}
              {p.budgetCredits ? ` / ${formatCredits(p.budgetCredits)}` : ""} cr
            </span>
          ) : null}
        </div>
        <div className="mt-1 flex min-w-0 items-center gap-2 text-[12.5px] text-subtle">
          {variant === "studio" ? (
            <span className={cn("inline-flex flex-none items-center gap-1.5 font-medium", TONE_TEXT[status.tone])}>
              <span className={cn("size-1.5 rounded-full", TONE_DOT[status.tone])} aria-hidden />
              {status.label}
            </span>
          ) : null}
          <span className="truncate">
            {variant === "studio" ? "" : `${FORMAT_LABEL[p.format]}, `}
            {p.mode === "one_shot" ? episodes : `${MODE_LABEL[p.mode]}, ${episodes}`}
          </span>
          <span className="ml-auto flex-none">{relativeTime(p.updatedAt)}</span>
        </div>
      </div>
    </Link>
  );
}

export function ProductionTileSkeleton() {
  return (
    <div>
      <div className="aspect-video animate-pulse rounded-[6px] bg-surface" />
      <div className="mt-3 h-3.5 w-2/3 animate-pulse rounded bg-surface-2" />
      <div className="mt-2 h-3 w-1/2 animate-pulse rounded bg-surface-2" />
    </div>
  );
}
