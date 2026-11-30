"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Code2, Link2, Play } from "lucide-react";
import { api, ApiError } from "@/lib/api/client";
import type { EpisodeDTO, ProductionStateDTO } from "@/lib/api/types";
import { Brand } from "@/components/shell/brand";
import { Button, Popover, PopoverContent, PopoverTrigger, Skeleton } from "@/components/ui";
import { cn, formatDuration } from "@/lib/utils";
import { BRAND } from "@/lib/brand";
import { ChannelPlayer } from "./channel-player";
import { CopyRow, embedSnippet, useCopy } from "./share-bits";

const cssAspect = (ar: string) => {
  const [w, h] = ar.split(":").map(Number);
  return w && h ? `${w} / ${h}` : "16 / 9";
};

export function useWatch(id: string) {
  return useQuery<ProductionStateDTO>({
    queryKey: ["watch", id],
    queryFn: () => api.watch(id),
    refetchInterval: (q) => (q.state.data?.stream.live ? 15_000 : false),
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });
}

/** Public cinema page: the channel player, episodes, share and embed. Works signed out. */
export function WatchPage({ id }: { id: string }) {
  const q = useWatch(id);
  const [replayId, setReplayId] = React.useState<string | null>(null);
  const [origin, setOrigin] = React.useState("");
  const { copied, copy } = useCopy();
  React.useEffect(() => setOrigin(window.location.origin), []);

  return (
    <div className="min-h-dvh bg-background text-fg">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 md:px-8">
        <Brand href="/" />
        <Button variant="primary" size="sm" asChild>
          <Link href={`/app/director/new`}>Make your own</Link>
        </Button>
      </header>

      <main className="mx-auto w-full max-w-[1200px] px-4 py-6 md:px-8 md:py-8">
        {q.isPending ? (
          <div className="space-y-4">
            <Skeleton className="aspect-video w-full rounded-[6px]" />
            <Skeleton className="h-8 w-72" />
            <Skeleton className="h-4 w-full max-w-xl" />
          </div>
        ) : q.isError || !q.data ? (
          <Unavailable notFound={q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 403)} onRetry={() => void q.refetch()} />
        ) : (
          <Cinema
            state={q.data}
            replayId={replayId}
            setReplayId={setReplayId}
            share={
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => void copy("link", `${origin}/watch/${id}`)}>
                  <Link2 /> {copied === "link" ? "Link copied" : "Copy link"}
                </Button>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm">
                      <Code2 /> Embed
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-[340px] space-y-2">
                    <div className="text-sm font-medium">Put this channel on your site</div>
                    <CopyRow label="Embed code" value={embedSnippet(origin, id, q.data.production.title)} copied={copied === "embed"} onCopy={() => void copy("embed", embedSnippet(origin, id, q.data.production.title))} multiline />
                  </PopoverContent>
                </Popover>
              </div>
            }
          />
        )}

        <section className="mt-14 rounded-[6px] border border-border bg-surface px-6 py-8 text-center">
          <h2 className="t-title text-[22px]">Make your own channel</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">Describe a film in one line. {BRAND.name} writes it, shoots it and keeps it airing.</p>
          <Button variant="primary" size="lg" className="mt-4" asChild>
            <Link href="/app/director/new">Start a film</Link>
          </Button>
        </section>
      </main>
    </div>
  );
}

function Unavailable({ notFound, onRetry }: { notFound: boolean; onRetry: () => void }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-24 text-center">
      <h1 className="t-title text-[24px]">{notFound ? "This channel is not available" : "The channel did not load"}</h1>
      <p className="text-sm text-muted">{notFound ? "It may be private, or the link may be wrong." : "Check your connection and try again."}</p>
      {!notFound ? <Button variant="outline" onClick={onRetry}>Try again</Button> : null}
    </div>
  );
}

function Cinema({ state, replayId, setReplayId, share }: { state: ProductionStateDTO; replayId: string | null; setReplayId: (id: string | null) => void; share: React.ReactNode }) {
  const { production: p, episodes } = state;
  const published = episodes.filter((e) => e.status === "published");
  const upNext = episodes.find((e) => e.status !== "published" && e.status !== "failed");
  const latest = published[published.length - 1] ?? null;
  const replay = published.find((e) => e.id === replayId) ?? null;
  const shown = replay ?? latest;
  const live = !replay && state.stream.live;
  const poster = shown?.poster?.url ?? p.cover?.posterUrl ?? p.cover?.thumbnailUrl ?? null;

  return (
    <>
      <ChannelPlayer
        playlistUrl={replay ? null : state.stream.playlistUrl}
        live={live}
        fallbackSrc={shown?.render?.url ?? null}
        poster={poster}
        aspect={cssAspect(p.aspectRatio)}
        maxHeight="72vh"
        className="rounded-[6px] border border-border"
        label={replay ? `Episode ${replay.index + 1}${replay.title ? `: ${replay.title}` : ""}` : p.title}
        empty="The first episode is being made. Check back soon."
        topRight={replay ? <button type="button" onClick={() => setReplayId(null)} className="rounded-[4px] border border-border-strong px-2 py-0.5 text-[11.5px] font-semibold text-fg hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Back to channel</button> : null}
      />
      <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-2xl">
          <h1 className="t-title text-[28px] leading-tight md:text-[34px]">{p.title}</h1>
          {p.logline ? <p className="mt-2 text-[15px] leading-relaxed text-muted">{p.logline}</p> : null}
          <p className="mt-2 text-xs text-subtle">
            {state.stream.live ? "On air now. " : ""}
            {published.length} {published.length === 1 ? "episode" : "episodes"}
          </p>
        </div>
        {share}
      </div>

      <section className="mt-10" aria-labelledby="eps-h">
        <h2 id="eps-h" className="mb-3 text-[15px] font-semibold">Episodes</h2>
        {published.length === 0 && !upNext ? (
          <p className="rounded-[6px] border border-border bg-surface px-4 py-8 text-center text-sm text-muted">No episodes have aired yet.</p>
        ) : (
          <ul className="grid gap-1 sm:grid-cols-2">
            {published.map((e) => (
              <EpisodeCard key={e.id} e={e} aspect={cssAspect(p.aspectRatio)} active={shown?.id === e.id} onPlay={() => { setReplayId(e.id); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
            ))}
            {upNext ? (
              <li className="flex items-center gap-3 rounded-[6px] border border-dashed border-border-strong p-3">
                <span className="grid h-[72px] w-32 flex-none place-items-center rounded-[4px] bg-surface"><span className="tally-dot is-live size-2" aria-hidden /></span>
                <div className="min-w-0">
                  <div className="text-[13px] font-medium">Up next is being shot</div>
                  <div className="truncate text-xs text-muted">Episode {upNext.index + 1}{upNext.title ? `: ${upNext.title}` : ""}</div>
                </div>
              </li>
            ) : null}
          </ul>
        )}
      </section>
    </>
  );
}

function EpisodeCard({ e, aspect, active, onPlay }: { e: EpisodeDTO; aspect: string; active: boolean; onPlay: () => void }) {
  const img = e.poster?.thumbnailUrl ?? e.poster?.url ?? e.render?.posterUrl ?? e.render?.thumbnailUrl ?? null;
  return (
    <li>
      <button type="button" onClick={onPlay} className={cn("group flex w-full gap-3 rounded-[6px] border p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", active ? "border-grade/60 bg-grade/[0.05]" : "border-border hover:bg-surface")} aria-label={`Play episode ${e.index + 1}`}>
        <span className="relative block w-32 flex-none overflow-hidden rounded-[4px] bg-surface" style={{ aspectRatio: aspect }}>
          {img ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={img} alt="" className="absolute inset-0 size-full object-cover" loading="lazy" />
          ) : null}
          <span className="absolute inset-0 grid place-items-center bg-black/0 text-fg opacity-0 transition group-hover:bg-black/40 group-hover:opacity-100"><Play className="size-5" /></span>
        </span>
        <span className="min-w-0">
          <span className="block text-[13px] font-medium">{e.index + 1}. {e.title ?? "Untitled"}</span>
          {e.durationMs ? <span className="t-data block text-xs text-subtle">{formatDuration(e.durationMs)}</span> : null}
          {e.synopsis ? <span className="mt-1 line-clamp-3 block text-xs leading-snug text-muted">{e.synopsis}</span> : null}
        </span>
      </button>
    </li>
  );
}
