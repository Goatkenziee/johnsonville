"use client";
import Link from "next/link";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui";
import { PrintFrame, printStateFor } from "@/components/media/print-frame";
import { cn } from "@/lib/utils";
import { useDevelopingGenerations, useRunningProductions } from "./use-shell-data";

const STATUS_WORDS: Record<string, string> = {
  planning: "Writing",
  casting: "Casting",
  producing: "Generating shots",
  editing: "Editing",
  publishing: "Publishing",
};

function toolHref(kind: string): string {
  if (kind.includes("image") || ["inpaint", "outpaint", "relight", "virtual-try-on", "remove-background"].includes(kind)) return "/app/image";
  if (["text-to-speech", "sound-effect", "music", "video-to-audio", "lipsync", "talking-avatar"].includes(kind)) return "/app/voices";
  return "/app/video";
}

/** Job tray: queued and running generations and productions with small live thumbnails. */
export function JobTray({ compact }: { compact?: boolean }) {
  const { developing } = useDevelopingGenerations();
  const { running } = useRunningProductions();
  const count = developing.length + running.length;
  const avg = developing.length ? developing.reduce((s, g) => s + (g.status === "running" ? g.progress : 0), 0) / developing.length : 0;
  const pct = count ? Math.max(8, Math.round(avg * 100)) : 0;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex h-[34px] items-center gap-2 rounded-md border border-border px-[11px] text-[13px] font-[560] text-fg hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            count === 0 && "text-muted",
          )}
          aria-label={count ? `${count} running. Show jobs` : "Nothing running. Show jobs"}
        >
          <span
            aria-hidden
            className="size-4 rounded-full"
            style={{
              background: count
                ? `conic-gradient(var(--tungsten) 0 ${pct}%, var(--booth-3) ${pct}% 100%)`
                : "var(--booth-3)",
              WebkitMask: "radial-gradient(circle, transparent 4.5px, #000 5px)",
              mask: "radial-gradient(circle, transparent 4.5px, #000 5px)",
            }}
          />
          {compact ? (count ? <span className="t-data">{count}</span> : null) : <span>{count ? `${count} running` : "Idle"}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,360px)] p-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <p className="text-sm font-semibold">Running now</p>
          <Link href="/app/library" className="text-xs text-muted hover:text-fg">
            Open library
          </Link>
        </div>
        {count === 0 ? (
          <p className="px-4 py-6 text-sm text-muted">Nothing is running. New generations and productions show here until they finish.</p>
        ) : (
          <ul className="max-h-[60vh] overflow-y-auto py-1">
            {running.map((p) => (
              <li key={p.id}>
                <Link href={`/app/director/${p.id}`} className="flex items-center gap-3 px-4 py-2 hover:bg-elevated-2">
                  <PrintFrame
                    state="developing"
                    progress={0.5}
                    imageSrc={p.cover?.thumbnailUrl ?? p.cover?.url}
                    aspect="16 / 9"
                    className="w-16 flex-none"
                    />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold">{p.title}</span>
                    <span className="block text-xs text-muted">
                      {STATUS_WORDS[p.status] ?? p.status}, episode <span className="t-data">{p.currentEpisode || 1}</span>
                    </span>
                  </span>
                </Link>
              </li>
            ))}
            {developing.map((g) => (
              <li key={g.id}>
                <Link href={toolHref(g.kind)} className="flex items-center gap-3 px-4 py-2 hover:bg-elevated-2">
                  <PrintFrame
                    state={printStateFor(g.status)}
                    progress={g.progress}
                    aspect="16 / 9"
                    className="w-16 flex-none"
                    imageSrc={g.outputs[0]?.thumbnailUrl ?? g.outputs[0]?.posterUrl ?? null}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{g.prompt || g.modelName}</span>
                    <span className="block text-xs text-muted">
                      {g.modelName}
                      {", "}
                      {g.status === "queued" ? "queued" : <span className="t-data">{Math.round(g.progress * 100)}%</span>}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
