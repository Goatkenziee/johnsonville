"use client";
/**
 * Takes kit: `groupGenerations` (one submit = one group), `GenerationGroup` (prompt + compact
 * meta header) and `ResultCard` (one output as a PrintFrame with status, keep toggle and hover
 * tools). Pass one `useTakeActions()` instance down from the column so dialogs aren't duplicated.
 */
import * as React from "react";
import { ArrowUpRight, Download, Expand, Globe, Lock, MoreHorizontal, Mic, RotateCcw, Shuffle, Star, Trash2, Wand2, ImagePlay, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Tooltip } from "@/components/ui";
import { PrintFrame, printStateFor } from "@/components/media/print-frame";
import { PromptText } from "@/components/create/script-box";
import { useLiveEvent, type LiveEvent } from "@/hooks/use-live-events";
import type { AssetDTO, GenerationDTO } from "@/lib/api/types";
import { getPreset } from "@/lib/presets";
import { cn, formatDuration, relativeTime } from "@/lib/utils";
import type { TakeActions } from "./take-actions";

/** "16:9" → "16 / 9" (CSS aspect-ratio). */
export function aspectCss(ratio: string | null | undefined, fallback = "16 / 9"): string {
  if (!ratio) return fallback;
  const [w, h] = ratio.split(":");
  return w && h ? `${w} / ${h}` : fallback;
}

/** Aspect of a result: real media size first, then the requested ratio. */
export function resultAspect(g: GenerationDTO, a?: AssetDTO | null): string {
  if (a?.width && a.height) return `${a.width} / ${a.height}`;
  return aspectCss(g.params.aspectRatio, g.kind.includes("video") || g.kind === "lipsync" ? "16 / 9" : "1 / 1");
}

export interface GenGroup {
  id: string;
  gens: GenerationDTO[];
}

/** Consecutive generations with the same prompt, model and kind created within 2 minutes form one group. */
export function groupGenerations(gens: GenerationDTO[]): GenGroup[] {
  const out: GenGroup[] = [];
  for (const g of gens) {
    const last = out.at(-1);
    const head = last?.gens.at(-1);
    if (
      last &&
      head &&
      head.prompt === g.prompt &&
      head.modelId === g.modelId &&
      head.kind === g.kind &&
      Math.abs(new Date(head.createdAt).getTime() - new Date(g.createdAt).getTime()) < 120_000
    ) {
      last.gens.push(g);
    } else out.push({ id: g.id, gens: [g] });
  }
  // Oldest take first inside a group (lists arrive newest first).
  for (const grp of out) grp.gens.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return out;
}

/** One result tile per output; a generation still in progress counts as one slot per expected output. */
export interface ResultItem {
  gen: GenerationDTO;
  output: AssetDTO | null;
  index: number;
}

export function groupItems(grp: GenGroup): ResultItem[] {
  const items: ResultItem[] = [];
  for (const g of grp.gens) {
    if (g.outputs.length) g.outputs.forEach((o) => items.push({ gen: g, output: o, index: items.length }));
    else {
      const n = g.kind.includes("image") ? Math.max(1, g.params.numOutputs ?? 1) : 1;
      for (let i = 0; i < n; i++) items.push({ gen: g, output: null, index: items.length });
    }
  }
  return items;
}

const KIND_LABEL: Partial<Record<GenerationDTO["kind"], string>> = {
  "extend-video": "Extend",
  "video-to-video": "Restyle",
  "upscale-video": "Upscale",
  "upscale-image": "Upscale",
  "image-to-video": "From image",
  "frames-to-video": "Start and end",
  "image-edit": "Edit",
  "image-to-image": "From image",
};

/** Header of a group: the prompt (cast as pills) and a compact meta row. */
export function GenerationGroup({ group, children, className, id }: { group: GenGroup; children?: React.ReactNode; className?: string; id?: string }) {
  const g = group.gens[0]!;
  const move = getPreset(g.params.cameraMotionId)?.name;
  const meta: Array<[string, string]> = [["Model", g.modelName]];
  const kl = KIND_LABEL[g.kind];
  if (kl) meta.push(["Mode", kl]);
  if (move) meta.push(["Move", move]);
  if (g.params.durationSec) meta.push(["Length", `${g.params.durationSec} s`]);
  if (g.params.aspectRatio) meta.push(["Frame", g.params.aspectRatio]);
  meta.push(["Created", relativeTime(g.createdAt)]);
  return (
    <section id={id} tabIndex={-1} aria-label={g.prompt ? `Generation: ${g.prompt.slice(0, 80)}` : `Generation with ${g.modelName}`} className={cn("scroll-mt-24 outline-none", className)}>
      <header className="mb-3 grid gap-x-8 gap-y-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
        {g.prompt ? <PromptText text={g.prompt} className="line-clamp-2 max-w-[64ch] text-[14px] text-fg" /> : <p className="text-[14px] text-muted">No prompt</p>}
        <dl className="flex flex-wrap gap-x-5 gap-y-1">
          {meta.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-[11.5px] text-subtle">{k}</dt>
              <dd className={cn("max-w-[16ch] truncate text-[13px] font-semibold text-fg", (k === "Length" || k === "Frame") && "t-data")}>{v}</dd>
            </div>
          ))}
        </dl>
      </header>
      {children}
    </section>
  );
}

/** Smooth progress from live events (the list query refreshes less often than progress ticks). */
function useLiveProgress(g: GenerationDTO): number {
  const [live, setLive] = React.useState(0);
  const id = g.id;
  const active = g.status === "queued" || g.status === "running";
  const onEvent = React.useCallback(
    (e: LiveEvent) => {
      if (!active || e.type !== "generation.updated" || e.id !== id) return;
      const v = e.data?.progress;
      if (typeof v === "number") setLive((cur) => Math.max(cur, v));
    },
    [id, active],
  );
  useLiveEvent(onEvent);
  return Math.max(g.progress, live);
}

function ToolButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="inline-flex h-7 items-center gap-1.5 rounded-[4px] px-2 text-[12px] font-semibold text-fg hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5"
    >
      {children}
      <span className="max-[480px]:sr-only">{label}</span>
    </button>
  );
}

export interface ResultCardProps {
  item: ResultItem;
  /** "Take 2" / "Image 3". */
  label: string;
  actions: TakeActions;
  onOpen?: () => void;
  onRemix?: (g: GenerationDTO) => void;
  className?: string;
  /** Fixed aspect for uniform grids. */
  aspect?: string;
}

export function ResultCard({ item, label, actions, onOpen, onRemix, className, aspect }: ResultCardProps) {
  const { gen: g, output: o } = item;
  const progress = useLiveProgress(g);
  const state = printStateFor(g.status);
  const [kept, setKept] = React.useState(g.likesCount > 0);
  const [seenLikes, setSeenLikes] = React.useState(g.likesCount);
  if (seenLikes !== g.likesCount) {
    setSeenLikes(g.likesCount);
    setKept(g.likesCount > 0);
  }
  const isVideo = o ? o.kind === "video" : g.kind.includes("video") || g.kind === "lipsync";
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  const done = state === "printed" && !!o;

  const chip =
    state === "queued" ? (
      "Queued"
    ) : state === "developing" ? (
      <span className="t-data">Generating {pct}%</span>
    ) : null;

  const failedOverlay =
    state === "ng" ? (
      <div className="absolute inset-0 flex flex-col items-start justify-end gap-2 p-3">
        <p className="line-clamp-2 max-w-[48ch] text-[12.5px] font-medium text-fg">{g.status === "canceled" ? "Canceled" : g.error || "The model returned an error."}</p>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted">Not billed</span>
          <button
            type="button"
            onClick={() => void actions.retry(g)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-border-strong bg-black/60 px-2.5 text-xs font-semibold text-fg hover:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCcw className="size-3.5" aria-hidden /> Retry
          </button>
        </div>
      </div>
    ) : null;

  const tools = done ? (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between bg-gradient-to-b from-black/0 via-black/0 to-black/70 p-2 opacity-0 transition-opacity duration-150 group-hover/card:opacity-100 group-focus-within/card:opacity-100 [@media(hover:none)]:opacity-100">
      <div />
      <div className="pointer-events-auto flex items-center gap-0.5">
        <ToolButton label="Upscale" onClick={() => void actions.upscale(o, g)}>
          <ArrowUpRight aria-hidden />
        </ToolButton>
        {isVideo ? (
          <>
            <ToolButton label="Extend" onClick={() => void actions.extend(o, g)}>
              <Expand aria-hidden />
            </ToolButton>
            <ToolButton label="Lip sync" onClick={() => actions.lipSync(o)}>
              <Mic aria-hidden />
            </ToolButton>
          </>
        ) : (
          <ToolButton label="Animate" onClick={() => actions.animate(o)}>
            <ImagePlay aria-hidden />
          </ToolButton>
        )}
        <span className="ml-auto" />
        <Tooltip content="Download">
          <button
            type="button"
            aria-label="Download"
            onClick={(e) => {
              e.stopPropagation();
              actions.download(o);
            }}
            className="inline-flex size-7 items-center justify-center rounded-[4px] text-fg hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Download className="size-3.5" aria-hidden />
          </button>
        </Tooltip>
        <MoreMenu item={item} actions={actions} onRemix={onRemix} />
      </div>
    </div>
  ) : null;

  const thumb = o?.thumbnailUrl ?? o?.posterUrl ?? (o?.kind === "image" ? o.url : null);

  return (
    <div className={cn("group/card min-w-0", className)}>
      <div
        role={done && onOpen ? "button" : undefined}
        tabIndex={done && onOpen ? 0 : undefined}
        aria-label={done ? `Open ${label}` : undefined}
        onClick={done ? onOpen : undefined}
        onKeyDown={(e) => {
          if (done && onOpen && (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
            e.preventDefault();
            onOpen();
          }
        }}
        className={cn("relative rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background", done && onOpen && "cursor-zoom-in")}
      >
        <PrintFrame
          state={state}
          progress={progress}
          imageSrc={thumb}
          videoSrc={isVideo && o ? o.url : null}
          aspect={aspect ?? resultAspect(g, o)}
          label={chip}
          badge={isVideo && o?.durationMs ? `${formatDuration(o.durationMs)}` : undefined}
          alt={g.prompt ?? label}
          className="overflow-hidden rounded-[6px]"
          ngMessage={false}
          overlay={failedOverlay ?? tools}
        />
      </div>
      <div className="mt-2 flex h-6 items-center gap-2 text-[13px]">
        <span className="font-semibold text-fg">{label}</span>
        <span className="min-w-0 truncate text-muted">
          {state === "queued" ? "Waiting to start" : state === "developing" ? (g.provider === "mock" ? "Offline preview" : g.modelName) : state === "ng" ? (g.status === "canceled" ? "Canceled" : "Failed") : g.isPublic ? "Published" : ""}
        </span>
        <span className="ml-auto flex items-center">
          {state === "queued" || state === "developing" ? (
            <button
              type="button"
              onClick={() => void actions.cancel(g)}
              className="inline-flex h-6 items-center gap-1 rounded-[4px] px-1.5 text-[12.5px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" aria-hidden /> Cancel
            </button>
          ) : done ? (
            <button
              type="button"
              aria-pressed={kept}
              aria-label={kept ? `Unkeep ${label}` : `Keep ${label}`}
              onClick={async () => {
                const prev = kept;
                setKept(!prev);
                setKept(await actions.toggleKeep(g, prev));
              }}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-[4px] px-1.5 text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                kept ? "text-grade" : "text-muted hover:text-fg",
              )}
            >
              <Star className={cn("size-3.5", kept && "fill-current")} aria-hidden />
              {kept ? "Kept" : "Keep"}
            </button>
          ) : null}
        </span>
      </div>
    </div>
  );
}

function MoreMenu({ item, actions, onRemix }: { item: ResultItem; actions: TakeActions; onRemix?: (g: GenerationDTO) => void }) {
  const { gen: g, output: o } = item;
  if (!o) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="More actions"
          onClick={(e) => e.stopPropagation()}
          className="inline-flex size-7 items-center justify-center rounded-[4px] text-fg hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-white/15"
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52" onClick={(e) => e.stopPropagation()}>
        {o.kind === "image" ? (
          <DropdownMenuItem onSelect={() => actions.useAsStartFrame(o)}>
            <ImagePlay aria-hidden /> Use as start frame
          </DropdownMenuItem>
        ) : null}
        {onRemix ? (
          <DropdownMenuItem onSelect={() => onRemix(g)}>
            <Shuffle aria-hidden /> Remix
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={() => void actions.upscale(o, g)}>
          <Wand2 aria-hidden /> Upscale
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => actions.download(o)}>
          <Download aria-hidden /> Download
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void actions.togglePublic(g)}>
          {g.isPublic ? <Lock aria-hidden /> : <Globe aria-hidden />} {g.isPublic ? "Unpublish" : "Publish"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem danger onSelect={() => actions.requestDelete(g)}>
          <Trash2 aria-hidden /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { MoreMenu as ResultMoreMenu };
