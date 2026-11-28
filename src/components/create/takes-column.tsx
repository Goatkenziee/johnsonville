"use client";
/**
 * TakesColumn: the results side of a create page. Infinite list of your generations for one
 * modality, grouped per submit, with filters (All / Kept / Failed), a grouped/wall view
 * toggle, the lightbox, and live progress.
 *
 *   <TakesColumn modality="video" focusId={lastSubmittedId} onRemix={(g) => composer.load(...)} />
 */
import * as React from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { AlertTriangle, ImageIcon, LayoutGrid, Rows3, Video } from "lucide-react";
import { Button, Skeleton } from "@/components/ui";
import { MediaLightbox } from "@/components/media/lightbox";
import { GenerationGroup, ResultCard, groupGenerations, groupItems, type GenGroup, type ResultItem } from "@/components/media/result-card";
import { useTakeActions } from "@/components/media/take-actions";
import { api, qk } from "@/lib/api/client";
import type { GenerationDTO } from "@/lib/api/types";
import { cn } from "@/lib/utils";

type Filter = "all" | "kept" | "failed";
type View = "grouped" | "wall";

const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: "all", label: "All" },
  { value: "kept", label: "Kept" },
  { value: "failed", label: "Failed" },
];

function matches(g: GenerationDTO, f: Filter) {
  if (f === "kept") return g.likesCount > 0;
  if (f === "failed") return g.status === "failed" || g.status === "canceled";
  return true;
}

export interface TakesColumnProps {
  modality: "image" | "video";
  /** Generation id to scroll to and focus once it shows up (new submit). */
  focusId?: string | null;
  onRemix?: (g: GenerationDTO) => void;
  /** Extra content at the top-right of the header (e.g. mobile composer trigger). */
  headerExtra?: React.ReactNode;
  className?: string;
}

export function TakesColumn({ modality, focusId, onRemix, headerExtra, className }: TakesColumnProps) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const [view, setView] = React.useState<View>("grouped");
  const [lightbox, setLightbox] = React.useState<{ items: ResultItem[]; index: number } | null>(null);
  const actions = useTakeActions();
  const sentinel = React.useRef<HTMLDivElement>(null);
  const noun = modality === "video" ? "Take" : "Image";

  const q = useInfiniteQuery({
    queryKey: qk.generations({ modality, excludeProductions: true }),
    queryFn: ({ pageParam }) => api.listGenerations({ modality, excludeProductions: true, cursor: pageParam, limit: 24 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Safety net when live events are unavailable: poll while anything is still running.
    refetchInterval: (query) =>
      query.state.data?.pages.some((p) => p.items.some((g) => g.status === "queued" || g.status === "running")) ? 5000 : false,
  });

  const all = React.useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const groups = React.useMemo(() => groupGenerations(all.filter((g) => matches(g, filter))), [all, filter]);

  // Infinite scroll.
  React.useEffect(() => {
    const el = sentinel.current;
    if (!el || !q.hasNextPage) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting) && !q.isFetchingNextPage) void q.fetchNextPage();
    }, { rootMargin: "800px" });
    io.observe(el);
    return () => io.disconnect();
  }, [q, q.hasNextPage, q.isFetchingNextPage]);

  // Scroll to + focus the newest submit.
  const focused = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!focusId || focused.current === focusId) return;
    const grp = groups.find((x) => x.gens.some((g) => g.id === focusId));
    if (!grp) return;
    focused.current = focusId;
    requestAnimationFrame(() => {
      const el = document.getElementById(`group-${grp.id}`);
      if (!el) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      el.focus({ preventScroll: true });
    });
  }, [focusId, groups]);

  const open = (grp: GenGroup | null, items: ResultItem[], index: number) => {
    void grp;
    setLightbox({ items, index });
  };

  const wallItems = React.useMemo(() => groups.flatMap((g) => groupItems(g)), [groups]);
  const titleId = React.useId();

  return (
    <section aria-labelledby={titleId} className={cn("min-w-0", className)}>
      <div className="sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-3 bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <h2 id={titleId} className="t-title text-[22px]">
          {modality === "video" ? "Takes" : "Images"}
        </h2>
        <div role="tablist" aria-label="Filter" className="inline-flex overflow-hidden rounded-[6px] border border-border-strong">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              role="tab"
              type="button"
              aria-selected={filter === f.value}
              onClick={() => setFilter(f.value)}
              className={cn(
                "h-8 border-r border-border-strong px-3 text-[13px] font-[560] transition-colors last:border-r-0 focus-visible:relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                filter === f.value ? "bg-[var(--daylight-soft)] text-grade" : "text-muted hover:text-fg",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1">
          {headerExtra}
          <div role="group" aria-label="View" className="flex items-center gap-0.5">
            {([
              ["grouped", Rows3, "Grouped by prompt"],
              ["wall", LayoutGrid, "Grid"],
            ] as const).map(([v, Icon, label]) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                aria-label={label}
                title={label}
                onClick={() => setView(v)}
                className={cn(
                  "inline-flex size-8 items-center justify-center rounded-[6px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  view === v ? "bg-surface-2 text-fg" : "text-subtle hover:text-fg",
                )}
              >
                <Icon className="size-4" aria-hidden />
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="pt-2">
        {q.isLoading ? (
          <LoadingTakes modality={modality} />
        ) : q.isError ? (
          <Quiet icon={<AlertTriangle aria-hidden />} title="Couldn't load your results" body="Check your connection and try again.">
            <Button size="sm" onClick={() => q.refetch()}>
              Retry
            </Button>
          </Quiet>
        ) : groups.length === 0 ? (
          filter === "all" ? (
            <Quiet
              icon={modality === "video" ? <Video aria-hidden /> : <ImageIcon aria-hidden />}
              title={modality === "video" ? "Your videos appear here" : "Your images appear here"}
              body="Describe a shot on the left and press Generate. Results land here as they render."
            />
          ) : (
            <Quiet
              icon={modality === "video" ? <Video aria-hidden /> : <ImageIcon aria-hidden />}
              title={filter === "kept" ? "Nothing kept yet" : "No failed results"}
              body={filter === "kept" ? "Press Keep under a result to collect it here." : "Everything rendered. Failed results are never billed."}
            >
              <Button size="sm" variant="ghost" onClick={() => setFilter("all")}>
                Show all
              </Button>
            </Quiet>
          )
        ) : view === "wall" ? (
          <ul className={cn("grid gap-1", modality === "video" ? "grid-cols-2 xl:grid-cols-3" : "grid-cols-2 md:grid-cols-3 xl:grid-cols-4")}>
            {wallItems.map((it, i) => (
              <li key={`${it.gen.id}-${it.output?.id ?? it.index}`}>
                <ResultCard
                  item={it}
                  label={`${noun} ${i + 1}`}
                  actions={actions}
                  onRemix={onRemix}
                  aspect={modality === "video" ? "16 / 9" : "1 / 1"}
                  onOpen={() => open(null, wallItems, i)}
                />
              </li>
            ))}
          </ul>
        ) : (
          <div className="grid gap-10">
            {groups.map((grp) => {
              const items = groupItems(grp);
              return (
                <GenerationGroup key={grp.id} id={`group-${grp.id}`} group={grp} className="border-t border-border pt-5 first:border-t-0 first:pt-0">
                  <ul className={cn("grid gap-x-1 gap-y-3", modality === "video" ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-2 lg:grid-cols-4")}>
                    {items.map((it) => (
                      <li key={`${it.gen.id}-${it.output?.id ?? it.index}`}>
                        <ResultCard item={it} label={`${noun} ${it.index + 1}`} actions={actions} onRemix={onRemix} onOpen={() => open(grp, items, it.index)} />
                      </li>
                    ))}
                  </ul>
                </GenerationGroup>
              );
            })}
          </div>
        )}
        <div ref={sentinel} aria-hidden className="h-px" />
        {q.isFetchingNextPage ? <p className="py-6 text-center text-sm text-subtle">Loading more</p> : null}
      </div>

      {lightbox ? (
        <MediaLightbox
          open
          onOpenChange={(o) => !o && setLightbox(null)}
          items={lightbox.items}
          index={lightbox.index}
          onIndexChange={(i) => setLightbox((l) => (l ? { ...l, index: i } : l))}
          actions={actions}
          onRemix={onRemix}
          labelFor={(i) => `${noun} ${i + 1}`}
        />
      ) : null}
      {actions.confirmDialog}
    </section>
  );
}

function Quiet({ icon, title, body, children }: { icon: React.ReactNode; title: string; body: string; children?: React.ReactNode }) {
  return (
    <div className="grid min-h-[320px] place-items-center rounded-[6px] border border-border bg-surface/40 px-6 py-16 text-center">
      <div className="grid max-w-sm justify-items-center gap-2">
        <span className="text-subtle [&_svg]:size-5">{icon}</span>
        <p className="text-[15px] font-semibold text-fg">{title}</p>
        <p className="text-sm text-muted">{body}</p>
        {children ? <div className="mt-2">{children}</div> : null}
      </div>
    </div>
  );
}

function LoadingTakes({ modality }: { modality: "image" | "video" }) {
  return (
    <div className="grid gap-10" aria-busy aria-label="Loading results">
      {[0, 1].map((k) => (
        <div key={k}>
          <Skeleton className="mb-2 h-4 w-2/3 rounded-[4px]" />
          <Skeleton className="mb-4 h-4 w-1/3 rounded-[4px]" />
          <div className={cn("grid gap-1", modality === "video" ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-2 lg:grid-cols-4")}>
            {Array.from({ length: modality === "video" ? 2 : 4 }, (_, i) => (
              <Skeleton key={i} className={cn("rounded-[6px]", modality === "video" ? "aspect-video" : "aspect-square")} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
