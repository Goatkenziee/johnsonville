"use client";
/**
 * MediaLightbox: full-bleed black stage for one result, a filmstrip of its siblings (same
 * group), the metadata slate and every action. Arrow keys move between siblings.
 *
 *   <MediaLightbox items={items} index={i} onIndexChange={setI} onOpenChange={...} actions={actions} />
 */
import * as React from "react";
import { Dialog as D } from "radix-ui";
import { ArrowUpRight, ChevronLeft, ChevronRight, Download, Expand, Globe, ImagePlay, Lock, Mic, Shuffle, Star, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui";
import { PromptText } from "@/components/create/script-box";
import type { GenerationDTO } from "@/lib/api/types";
import { getPreset } from "@/lib/presets";
import { cn, formatDuration } from "@/lib/utils";
import type { ResultItem } from "./result-card";
import type { TakeActions } from "./take-actions";

export function MediaLightbox({
  items,
  index,
  onIndexChange,
  open,
  onOpenChange,
  actions,
  onRemix,
  labelFor = (i) => `Take ${i + 1}`,
}: {
  items: ResultItem[];
  index: number;
  onIndexChange: (i: number) => void;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  actions: TakeActions;
  onRemix?: (g: GenerationDTO) => void;
  labelFor?: (i: number) => string;
}) {
  const ready = items.filter((x) => x.output);
  const cur = items[index];
  const o = cur?.output ?? null;
  const g = cur?.gen;
  const keptKey = `${g?.id}:${g?.likesCount}`;
  const [kept, setKept] = React.useState((g?.likesCount ?? 0) > 0);
  const [seenKey, setSeenKey] = React.useState(keptKey);
  if (seenKey !== keptKey) {
    setSeenKey(keptKey);
    setKept((g?.likesCount ?? 0) > 0);
  }

  const step = React.useCallback(
    (d: 1 | -1) => {
      if (!items.length) return;
      let i = index;
      for (let k = 0; k < items.length; k++) {
        i = (i + d + items.length) % items.length;
        if (items[i]?.output) break;
      }
      onIndexChange(i);
    },
    [index, items, onIndexChange],
  );

  if (!g || !o) return null;
  const move = getPreset(g.params.cameraMotionId)?.name;
  const slate: Array<[string, string]> = [
    ["Model", g.modelName],
    ...(move ? ([["Move", move]] as Array<[string, string]>) : []),
    ...(o.durationMs ? ([["Length", formatDuration(o.durationMs)]] as Array<[string, string]>) : []),
    ...(o.width && o.height ? ([["Size", `${o.width}×${o.height}`]] as Array<[string, string]>) : []),
    ...(g.params.aspectRatio ? ([["Frame", g.params.aspectRatio]] as Array<[string, string]>) : []),
    ["Cost", g.billing === "mock" ? "Offline preview" : g.billing === "byok" ? "Your key" : `${g.costCredits} credits`],
    ["Created", new Date(g.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })],
  ];
  const isVideo = o.kind === "video";

  const act = "inline-flex h-9 items-center gap-2 rounded-[6px] border border-border-strong px-3 text-[13px] font-[560] text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4";

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black" />
        <D.Content
          className="fixed inset-0 z-50 grid grid-rows-[minmax(0,1fr)_auto] bg-black text-fg outline-none lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-1"
          onKeyDown={(e) => {
            if ((e.target as HTMLElement).tagName === "VIDEO") return;
            if (e.key === "ArrowRight") step(1);
            if (e.key === "ArrowLeft") step(-1);
          }}
        >
          <D.Title className="sr-only">{labelFor(index)}</D.Title>
          <D.Description className="sr-only">{g.prompt ?? "Result"}</D.Description>
          {/* Stage */}
          <div className="relative flex min-h-0 flex-col">
            <div className="flex h-14 shrink-0 items-center gap-3 px-4">
              <D.Close className="inline-flex size-9 items-center justify-center rounded-[6px] text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Close">
                <X className="size-5" aria-hidden />
              </D.Close>
              <span className="text-sm font-semibold">{labelFor(index)}</span>
              <span className="t-data text-sm text-subtle">
                {ready.indexOf(cur) + 1} of {ready.length}
              </span>
            </div>
            <div className="relative grid min-h-0 flex-1 place-items-center px-4 pb-2 sm:px-14">
              {isVideo ? (
                <video key={o.id} src={o.url} poster={o.posterUrl ?? undefined} controls autoPlay loop playsInline className="max-h-full max-w-full rounded-[6px] bg-black" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={o.id} src={o.url} alt={g.prompt ?? "Result"} className="max-h-full max-w-full rounded-[6px] object-contain" />
              )}
              {ready.length > 1 ? (
                <>
                  <button type="button" onClick={() => step(-1)} aria-label="Previous" className="absolute left-2 top-1/2 hidden size-10 -translate-y-1/2 items-center justify-center rounded-full bg-surface/80 text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex">
                    <ChevronLeft className="size-5" aria-hidden />
                  </button>
                  <button type="button" onClick={() => step(1)} aria-label="Next" className="absolute right-2 top-1/2 hidden size-10 -translate-y-1/2 items-center justify-center rounded-full bg-surface/80 text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex">
                    <ChevronRight className="size-5" aria-hidden />
                  </button>
                </>
              ) : null}
            </div>
            {ready.length > 1 ? (
              <ul className="flex shrink-0 justify-center gap-1 overflow-x-auto px-4 pb-4 pt-2" aria-label="Siblings">
                {items.map((it, i) =>
                  it.output ? (
                    <li key={`${it.gen.id}-${it.output.id}`}>
                      <button
                        type="button"
                        onClick={() => onIndexChange(i)}
                        aria-label={labelFor(i)}
                        aria-current={i === index}
                        className={cn("block h-12 w-20 overflow-hidden rounded-[4px] border-2 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", i === index ? "border-grade" : "border-transparent opacity-60 hover:opacity-100")}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={it.output.thumbnailUrl ?? it.output.posterUrl ?? it.output.url} alt="" className="size-full object-cover" />
                      </button>
                    </li>
                  ) : null,
                )}
              </ul>
            ) : null}
          </div>
          {/* Slate */}
          <aside className="max-h-[42vh] overflow-y-auto border-t border-border bg-surface p-5 lg:max-h-none lg:border-l lg:border-t-0">
            {g.prompt ? <PromptText text={g.prompt} className="text-[14px] leading-relaxed" /> : <p className="text-sm text-muted">No prompt</p>}
            <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4">
              {slate.map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-[11.5px] text-subtle">{k}</dt>
                  <dd className="truncate text-[13px] font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-5 grid gap-2 border-t border-border pt-4">
              <div className="flex gap-2">
                <Button variant="outline" className="flex-1 rounded-[6px]" onClick={() => actions.download(o)}>
                  <Download aria-hidden /> Download
                </Button>
                <Button
                  variant="outline"
                  className={cn("rounded-[6px]", kept && "border-grade text-grade")}
                  aria-pressed={kept}
                  onClick={async () => {
                    const prev = kept;
                    setKept(!prev);
                    setKept(await actions.toggleKeep(g, prev));
                  }}
                >
                  <Star className={cn(kept && "fill-current")} aria-hidden /> {kept ? "Kept" : "Keep"}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={act} onClick={() => void actions.upscale(o, g)}>
                  <ArrowUpRight aria-hidden /> Upscale
                </button>
                {isVideo ? (
                  <>
                    <button type="button" className={act} onClick={() => void actions.extend(o, g)}>
                      <Expand aria-hidden /> Extend
                    </button>
                    <button type="button" className={act} onClick={() => actions.lipSync(o)}>
                      <Mic aria-hidden /> Lip sync
                    </button>
                  </>
                ) : (
                  <button type="button" className={act} onClick={() => actions.useAsStartFrame(o)}>
                    <ImagePlay aria-hidden /> Use as start frame
                  </button>
                )}
                {onRemix ? (
                  <button
                    type="button"
                    className={act}
                    onClick={() => {
                      onRemix(g);
                      onOpenChange(false);
                    }}
                  >
                    <Shuffle aria-hidden /> Remix
                  </button>
                ) : null}
                <button type="button" className={act} onClick={() => void actions.togglePublic(g)}>
                  {g.isPublic ? <Lock aria-hidden /> : <Globe aria-hidden />} {g.isPublic ? "Unpublish" : "Publish"}
                </button>
                <button
                  type="button"
                  className={cn(act, "text-danger hover:text-danger")}
                  onClick={() => {
                    onOpenChange(false);
                    actions.requestDelete(g);
                  }}
                >
                  <Trash2 aria-hidden /> Delete
                </button>
              </div>
            </div>
          </aside>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
