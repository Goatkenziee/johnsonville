"use client";
import * as React from "react";
import type { EpisodeDTO, ProductionStateDTO } from "@/lib/api/types";
import { cn, formatDuration } from "@/lib/utils";
import { EPISODE_STATUS_LABEL } from "./labels";

type BarKind = "aired" | "building" | "queued" | "failed";

function kindOf(e: EpisodeDTO): BarKind {
  if (e.status === "failed") return "failed";
  if (e.status === "published") return "aired";
  if (e.status === "planned") return "queued";
  return "building";
}

/** One progress bar per episode: fill is episode.progress, the label says where it is. */
export function EpisodeBars({
  state,
  selectedId,
  onSelect,
}: {
  state: ProductionStateDTO;
  selectedId: string | null;
  onSelect: (e: EpisodeDTO) => void;
}) {
  const { production: p, episodes } = state;
  const ended = p.status === "stopped" || p.status === "completed" || p.status === "failed";
  const lastIndex = episodes.reduce((m, e) => Math.max(m, e.index), -1);
  const more = !ended && p.mode !== "one_shot" && (p.maxEpisodes === null || lastIndex + 1 < p.maxEpisodes);
  const target = p.targetEpisodeSeconds;
  const liveId = state.stream.live ? [...episodes].filter((e) => e.status === "published").sort((a, b) => b.index - a.index)[0]?.id : null;

  if (episodes.length === 0) {
    return (
      <div className="border-t border-border px-4 py-3">
        <Bar
          title="Episode 1"
          detail={`0:00 of ${formatDuration(target * 1000)}, ${p.status === "awaiting_approval" ? "waiting for you" : "planning"}`}
          fill={0.02}
          kind="building"
        />
      </div>
    );
  }
  return (
    <div className="max-h-[38dvh] overflow-y-auto border-t border-border lg:max-h-[168px]" role="listbox" aria-label="Episodes">
      {episodes.map((e) => {
        const k = kindOf(e);
        const secs = k === "aired" ? (e.durationMs ?? e.producedSeconds * 1000) / 1000 : e.producedSeconds;
        const stage = k === "building" ? EPISODE_STATUS_LABEL[e.status].toLowerCase() : k === "aired" ? (e.id === liveId ? "on air" : "aired") : k === "failed" ? "failed" : "queued";
        const title = `Episode ${e.index + 1}${e.title ? `: ${e.title}` : ""}`;
        const detail = `${formatDuration(secs * 1000)} of ${formatDuration(e.targetSeconds * 1000)}, ${stage}`;
        return (
          <button
            key={e.id}
            type="button"
            role="option"
            aria-selected={e.id === selectedId}
            onClick={() => onSelect(e)}
            className={cn(
              "block w-full px-4 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              e.id === selectedId ? "bg-surface" : "hover:bg-surface/60",
            )}
          >
            <Bar title={title} detail={detail} fill={k === "aired" ? 1 : e.progress} kind={k} live={e.id === liveId} />
          </button>
        );
      })}
      {more ? (
        <div className="px-4 py-2 opacity-70" aria-label={`Episode ${lastIndex + 2} is next`}>
          <Bar title={`Episode ${lastIndex + 2}`} detail={`Starts when episode ${lastIndex + 1} finishes`} fill={0} kind="queued" />
        </div>
      ) : null}
    </div>
  );
}

function Bar({ title, detail, fill, kind, live }: { title: string; detail: string; fill: number; kind: BarKind; live?: boolean }) {
  const pct = Math.round(Math.max(0, Math.min(1, fill)) * 100);
  const label = `${title}, ${detail}`;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-3 text-xs">
        <span className={cn("flex min-w-0 items-center gap-1.5", kind === "building" ? "text-fg" : kind === "failed" ? "text-danger" : "text-muted")}>
          {live ? <span className="tally-dot is-live size-1.5 flex-none" aria-hidden /> : null}
          <span className="truncate">{title}</span>
          <span className="ml-1 truncate text-subtle">{detail}</span>
        </span>
        <span className="t-data flex-none text-subtle">{kind === "queued" ? "" : `${pct}%`}</span>
      </div>
      <div className="h-[3px] overflow-hidden rounded-full bg-fg/10" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label}>
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-700 motion-reduce:transition-none",
            kind === "building" ? "bg-accent" : kind === "failed" ? "bg-danger" : "bg-fg/60",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
