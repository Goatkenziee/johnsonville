"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { api, qk } from "@/lib/api/client";
import type { EpisodeDTO } from "@/lib/api/types";
import { timelineDurationMs } from "@/lib/timeline/schema";
import { LANES, clipDur, clipLabel, laneOf } from "@/components/editor/model";
import { Button, Skeleton } from "@/components/ui";
import { cn, formatDuration } from "@/lib/utils";

const CLIP_TONE: Record<string, string> = {
  Captions: "bg-surface-2 text-muted",
  Picture: "bg-grade/25 text-fg",
  Dialogue: "bg-success/25 text-fg",
  Score: "bg-accent/20 text-fg",
  Effects: "bg-fg/10 text-muted",
  Titles: "bg-surface-2 text-fg",
};

/** Compact read-only cut of the selected episode; opens the full editor. */
export function TimelineStrip({ episode }: { episode: EpisodeDTO | null }) {
  const id = episode?.timelineId ?? null;
  const q = useQuery({ queryKey: id ? qk.timeline(id) : ["timeline", "none"], queryFn: () => api.timeline(id!), enabled: !!id, retry: false });
  const tl = q.data?.data;
  const total = tl ? Math.max(1000, timelineDurationMs(tl)) : 1;
  const lanes = React.useMemo(() => {
    if (!tl) return [];
    return LANES.map((lane) => ({ lane, clips: tl.tracks.filter((t) => laneOf(t) === lane).flatMap((t) => t.clips) })).filter((l) => l.clips.length > 0);
  }, [tl]);

  return (
    <section aria-label="Cut" className="border-t border-border bg-background">
      <div className="flex items-center gap-3 px-4 py-2 text-[13px]">
        <span className="font-semibold text-fg">{episode ? `Episode ${episode.index + 1} cut` : "Cut"}</span>
        {tl ? <span className="t-data text-muted">{formatDuration(total)}</span> : null}
        <span className="ml-auto" />
        {id ? (
          <Button variant="outline" size="xs" asChild>
            <Link href={`/app/edit/${id}`}>
              <ExternalLink /> Open in editor
            </Link>
          </Button>
        ) : null}
      </div>
      <div className="px-4 pb-3">
        {!episode ? (
          <p className="text-[13px] text-subtle">The cut appears here once an episode has been shot.</p>
        ) : !id ? (
          <p className="text-[13px] text-subtle">The Director has not assembled episode {episode.index + 1} yet. The cut appears here after the shots are printed.</p>
        ) : q.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : q.isError || !tl ? (
          <p className="text-[13px] text-subtle">The cut could not be loaded. It will retry when the production updates.</p>
        ) : (
          <div className="grid grid-cols-[64px_minmax(0,1fr)] gap-x-2 gap-y-0.5">
            {lanes.map(({ lane, clips }) => (
              <React.Fragment key={lane}>
                <span className="self-center text-[11.5px] text-subtle">{lane}</span>
                <div className="relative h-[18px] overflow-hidden rounded-[3px] bg-surface">
                  {clips.map((c) => (
                    <div
                      key={c.id}
                      title={clipLabel(c)}
                      className={cn("absolute inset-y-px truncate rounded-[2px] border-l border-black/50 px-1 text-[10.5px] leading-[16px]", CLIP_TONE[lane])}
                      style={{ left: `${(c.startMs / total) * 100}%`, width: `${Math.max(0.4, (clipDur(c) / total) * 100)}%` }}
                    >
                      {lane === "Picture" || lane === "Captions" || lane === "Titles" ? clipLabel(c) : null}
                    </div>
                  ))}
                </div>
              </React.Fragment>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
