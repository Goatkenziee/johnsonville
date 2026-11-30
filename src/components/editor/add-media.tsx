"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Music, Plus } from "lucide-react";
import { api, qk } from "@/lib/api/client";
import type { AssetDTO } from "@/lib/api/types";
import { Button, Popover, PopoverContent, PopoverTrigger, Skeleton } from "@/components/ui";
import { formatDuration } from "@/lib/utils";

/** Pick something from the library to append to the timeline. */
export function AddMedia({ onAdd }: { onAdd: (a: AssetDTO) => void }) {
  const [open, setOpen] = React.useState(false);
  const q = useQuery({ queryKey: qk.assets({ picker: true }), queryFn: () => api.assets({ limit: 40 }), enabled: open, staleTime: 15_000 });
  const items = (q.data?.items ?? []).filter((a) => a.kind === "video" || a.kind === "image" || a.kind === "audio");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          <Plus /> Add media
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[340px]">
        <div className="mb-2 text-[13px] font-semibold">Add from your library</div>
        {q.isPending ? (
          <div className="grid grid-cols-3 gap-1">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="aspect-video" />)}</div>
        ) : q.isError ? (
          <p className="text-xs text-muted">The library could not be loaded.</p>
        ) : items.length === 0 ? (
          <p className="text-xs text-muted">Your library is empty. Generate something first, then add it here.</p>
        ) : (
          <ul className="grid max-h-72 grid-cols-3 gap-1 overflow-y-auto">
            {items.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => {
                    onAdd(a);
                    setOpen(false);
                  }}
                  className="group relative block aspect-video w-full overflow-hidden rounded-[4px] border border-border bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Add ${a.title ?? a.kind}`}
                >
                  {a.kind === "audio" ? (
                    <span className="grid size-full place-items-center text-subtle"><Music className="size-5" /></span>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.thumbnailUrl ?? a.posterUrl ?? a.url} alt="" className="size-full object-cover" loading="lazy" />
                  )}
                  {a.durationMs ? <span className="absolute bottom-0.5 right-0.5 rounded-[3px] bg-black/70 px-1 text-[10px]">{formatDuration(a.durationMs)}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
