"use client";
/**
 * ToolResults: the results stage of a tool page for any mix of TaskKinds (image, video, audio,
 * transcripts). Image/video outputs use the shared ResultCard + lightbox; audio and transcripts
 * get compact rows with an inline player.
 *
 *   <ToolResults kinds={["upscale-image"]} title="Results" emptyTitle="Upscaled images appear here" />
 */
import * as React from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { AlertTriangle, AudioLines, Copy, Download, Loader2, RotateCcw, type LucideIcon } from "lucide-react";
import { Button, Skeleton, toast } from "@/components/ui";
import { MediaLightbox } from "@/components/media/lightbox";
import { GenerationGroup, ResultCard, groupGenerations, groupItems, type ResultItem } from "@/components/media/result-card";
import { downloadAsset, useTakeActions } from "@/components/media/take-actions";
import { api, qk } from "@/lib/api/client";
import type { AssetDTO, GenerationDTO } from "@/lib/api/types";
import { TASK_MODALITY, type TaskKind } from "@/lib/types/generation";
import { cn, formatDuration, relativeTime } from "@/lib/utils";

export interface ToolResultsProps {
  kinds: TaskKind[];
  title?: string;
  emptyTitle: string;
  emptyBody?: string;
  emptyIcon?: LucideIcon;
  /** Extra client-side filter (e.g. only generations made by one template). */
  filter?: (g: GenerationDTO) => boolean;
  /** Remix handler (loads a result back into the tool). */
  onRemix?: (g: GenerationDTO) => void;
  className?: string;
}

function modalityOf(kinds: TaskKind[]): "image" | "video" | "audio" {
  const m = TASK_MODALITY[kinds[0]!];
  return m === "text" ? "audio" : m;
}

export function ToolResults({ kinds, title = "Results", emptyTitle, emptyBody, emptyIcon: Icon = AudioLines, onRemix, className, filter }: ToolResultsProps) {
  const actions = useTakeActions();
  const modality = modalityOf(kinds);
  const kindKey = kinds.join(",");
  const [lightbox, setLightbox] = React.useState<{ items: ResultItem[]; index: number } | null>(null);
  const sentinel = React.useRef<HTMLDivElement>(null);

  const q = useInfiniteQuery({
    queryKey: qk.generations({ modality, excludeProductions: true, tool: kindKey }),
    queryFn: ({ pageParam }) => api.listGenerations({ modality, excludeProductions: true, cursor: pageParam, limit: 40 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: (query) => (query.state.data?.pages.some((p) => p.items.some((g) => g.status === "queued" || g.status === "running")) ? 5000 : false),
  });
  const all = React.useMemo(() => (q.data?.pages.flatMap((p) => p.items) ?? []).filter((g) => kinds.includes(g.kind) && (!filter || filter(g))), [q.data, kinds, filter]);
  const groups = React.useMemo(() => groupGenerations(all), [all]);

  React.useEffect(() => {
    const el = sentinel.current;
    if (!el || !q.hasNextPage) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && !q.isFetchingNextPage && void q.fetchNextPage(), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [q]);

  const visual = modality !== "audio";
  return (
    <section aria-label={title} className={cn("min-w-0", className)}>
      <div className="sticky top-0 z-10 -mx-4 bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <h2 className="t-title text-[22px]">{title}</h2>
      </div>
      {q.isLoading ? (
        <div className="grid gap-6" aria-busy aria-label="Loading results">
          {[0, 1].map((k) => (
            <div key={k} className="grid gap-2">
              <Skeleton className="h-4 w-2/3 rounded-[4px]" />
              <Skeleton className={cn("rounded-[6px]", visual ? "aspect-video" : "h-16")} />
            </div>
          ))}
        </div>
      ) : q.isError ? (
        <Quiet icon={AlertTriangle} title="Couldn't load your results" body="Check your connection and try again.">
          <Button size="sm" onClick={() => q.refetch()}>
            Retry
          </Button>
        </Quiet>
      ) : groups.length === 0 ? (
        <Quiet icon={Icon} title={emptyTitle} body={emptyBody ?? "Fill in the inputs on the left and press the button. Results land here as they finish."} />
      ) : visual ? (
        <div className="grid gap-10">
          {groups.map((grp) => {
            const items = groupItems(grp);
            return (
              <GenerationGroup key={grp.id} group={grp} className="border-t border-border pt-5 first:border-t-0 first:pt-0">
                <ul className={cn("grid gap-x-1 gap-y-3", modality === "video" ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-2 xl:grid-cols-3")}>
                  {items.map((it) => (
                    <li key={`${it.gen.id}-${it.output?.id ?? it.index}`}>
                      <ResultCard item={it} label={`Result ${it.index + 1}`} actions={actions} onRemix={onRemix} onOpen={() => setLightbox({ items, index: it.index })} />
                    </li>
                  ))}
                </ul>
              </GenerationGroup>
            );
          })}
        </div>
      ) : (
        <ul className="grid gap-2">
          {all.map((g) => (
            <li key={g.id}>
              <AudioRow g={g} onRetry={() => void actions.retry(g)} onDelete={() => actions.requestDelete(g)} />
            </li>
          ))}
        </ul>
      )}
      <div ref={sentinel} aria-hidden className="h-px" />
      {q.isFetchingNextPage ? <p className="py-6 text-center text-sm text-subtle">Loading more</p> : null}
      {lightbox ? (
        <MediaLightbox
          open
          onOpenChange={(o) => !o && setLightbox(null)}
          items={lightbox.items}
          index={lightbox.index}
          onIndexChange={(i) => setLightbox((l) => (l ? { ...l, index: i } : l))}
          actions={actions}
          onRemix={onRemix}
          labelFor={(i) => `Result ${i + 1}`}
        />
      ) : null}
      {actions.confirmDialog}
    </section>
  );
}

function Quiet({ icon: Icon, title, body, children }: { icon: LucideIcon; title: string; body: string; children?: React.ReactNode }) {
  return (
    <div className="grid min-h-[320px] place-items-center rounded-[6px] border border-border bg-surface/40 px-6 py-16 text-center">
      <div className="grid max-w-sm justify-items-center gap-2">
        <Icon className="size-5 text-subtle" aria-hidden />
        <p className="text-[15px] font-semibold text-fg">{title}</p>
        <p className="text-sm text-muted">{body}</p>
        {children ? <div className="mt-2">{children}</div> : null}
      </div>
    </div>
  );
}

function Transcript({ asset }: { asset: AssetDTO }) {
  const [text, setText] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    fetch(asset.url)
      .then((r) => r.text())
      .then((t) => live && setText(t))
      .catch(() => live && setText(""));
    return () => {
      live = false;
    };
  }, [asset.url]);
  if (text === null) return <Skeleton className="h-12 w-full rounded-[4px]" />;
  return (
    <div className="grid gap-2">
      <p className="max-h-48 overflow-y-auto whitespace-pre-wrap text-[14px] leading-relaxed text-fg">{text || "No speech detected."}</p>
      <div>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => toast.success("Transcript copied"));
          }}
        >
          <Copy /> Copy transcript
        </Button>
      </div>
    </div>
  );
}

/** One audio / transcript generation as a compact row. */
export function AudioRow({ g, onRetry, onDelete }: { g: GenerationDTO; onRetry?: () => void; onDelete?: () => void }) {
  const active = g.status === "queued" || g.status === "running";
  const audio = g.outputs.filter((o) => o.kind === "audio");
  const text = g.outputs.filter((o) => o.mime.startsWith("text/"));
  const pct = Math.round(g.progress * 100);
  const summary = g.prompt || g.params.text || (g.kind === "speech-to-text" ? "Transcription" : "Untitled");
  return (
    <article className="rounded-[6px] border border-border bg-surface p-3.5">
      <header className="mb-2 flex items-start justify-between gap-3">
        <p className="line-clamp-2 min-w-0 text-[14px] text-fg">{summary}</p>
        <div className="flex shrink-0 items-center gap-1 text-[12.5px] text-subtle">
          <span>{g.modelName}</span>
          <span aria-hidden>·</span>
          <span>{relativeTime(g.createdAt)}</span>
        </div>
      </header>
      {active ? (
        <div className="grid gap-1.5" role="status">
          <div className="h-1 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(6, pct)}%` }} />
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden /> {g.status === "queued" ? "Queued" : `Generating ${pct}%`}
          </p>
        </div>
      ) : g.status === "failed" || g.status === "canceled" ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-[13px] text-muted">{g.status === "canceled" ? "Canceled" : g.error || "The model returned an error."} Not billed.</p>
          {onRetry ? (
            <Button size="xs" variant="outline" onClick={onRetry}>
              <RotateCcw /> Retry
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-2">
          {audio.map((a) => (
            <div key={a.id} className="flex items-center gap-2">
              <audio controls preload="none" src={a.url} className="h-9 min-w-0 flex-1" aria-label="Audio result" />
              {a.durationMs ? <span className="t-data shrink-0 text-xs text-subtle">{formatDuration(a.durationMs)}</span> : null}
              <Button size="icon-sm" variant="ghost" aria-label="Download" onClick={() => downloadAsset(a)}>
                <Download />
              </Button>
            </div>
          ))}
          {text.map((t) => (
            <Transcript key={t.id} asset={t} />
          ))}
          {!audio.length && !text.length ? <p className="text-[13px] text-muted">No output was returned.</p> : null}
        </div>
      )}
      {onDelete && !active ? (
        <div className="mt-2 flex justify-end">
          <button type="button" onClick={onDelete} className="text-xs text-subtle hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Delete
          </button>
        </div>
      ) : null}
    </article>
  );
}
