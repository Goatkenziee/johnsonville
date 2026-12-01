"use client";
import * as React from "react";
import Link from "next/link";
import { useInfiniteQuery } from "@tanstack/react-query";
import { AlertTriangle, Plus, RadioTower } from "lucide-react";
import { api, ApiError, qk } from "@/lib/api/client";
import type { ProductionSummaryDTO } from "@/lib/api/types";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { ProductionTile, ProductionTileSkeleton } from "./production-tile";
import { RUNNING } from "./labels";

export function useProductions() {
  return useInfiniteQuery({
    queryKey: [...qk.productions, "list"],
    queryFn: ({ pageParam }) => api.productions(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function PageHead({ title, sub, action }: { title: string; sub?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 pb-6">
      <div className="min-w-0">
        <h1 className="t-title text-[26px] leading-tight text-fg">{title}</h1>
        {sub ? <p className="mt-1 text-sm text-muted">{sub}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function ErrorBlock({ error, onRetry, what = "productions" }: { error: unknown; onRetry?: () => void; what?: string }) {
  const notReady = error instanceof ApiError && (error.status === 404 || error.status === 501);
  return (
    <div className="flex flex-col items-center gap-3 rounded-[6px] border border-border bg-surface px-6 py-14 text-center">
      <AlertTriangle className="size-5 text-subtle" aria-hidden />
      <div className="max-w-md space-y-1">
        <p className="text-[15px] font-semibold text-fg">{notReady ? `${what[0]?.toUpperCase()}${what.slice(1)} are not available yet` : `Could not load ${what}`}</p>
        <p className="text-sm text-muted">
          {notReady ? "This part of the studio is still being set up on the server. Try again in a minute." : error instanceof Error ? error.message : "Something went wrong."}
        </p>
      </div>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

function Grid({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-1 gap-x-1 gap-y-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4", className)}>{children}</div>;
}

export function ProductionsList() {
  const q = useProductions();
  const items = React.useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const running = items.filter((p) => RUNNING.has(p.status) || p.status === "awaiting_approval").length;

  return (
    <div className="mx-auto w-full max-w-[1600px] px-4 py-6 md:px-6 md:py-8">
      <PageHead
        title="Productions"
        sub={items.length ? `${items.length} ${items.length === 1 ? "production" : "productions"}${running ? `, ${running} in progress` : ""}` : "One line in, a finished film out."}
        action={
          items.length ? (
            <Button variant="primary" asChild>
              <Link href="/app/director/new">
                <Plus />
                Start a film
              </Link>
            </Button>
          ) : null
        }
      />
      {q.isPending ? (
        <Grid>
          {Array.from({ length: 6 }, (_, i) => (
            <ProductionTileSkeleton key={i} />
          ))}
        </Grid>
      ) : q.isError ? (
        <ErrorBlock error={q.error} onRetry={() => void q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyChannel />
      ) : (
        <>
          <Grid>
            {items.map((p) => (
              <ProductionTile key={p.id} p={p} />
            ))}
          </Grid>
          {q.hasNextPage ? (
            <div className="mt-8 flex justify-center">
              <Button variant="outline" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>
                Load more
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

export function EmptyChannel({ title = "Nothing is playing on your channel yet" }: { title?: string }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-[6px] border border-border bg-surface px-6 py-20 text-center">
      <RadioTower className="size-6 text-subtle" strokeWidth={1.6} aria-hidden />
      <div className="max-w-md space-y-1.5">
        <h2 className="t-title text-[22px] text-fg">{title}</h2>
        <p className="text-sm text-muted">
          Describe a film in one line. The Director writes the treatment, casts it, shoots every shot, checks each take and edits the episode. Planning is free.
        </p>
      </div>
      <Button variant="primary" size="lg" asChild>
        <Link href="/app/director/new">Start a film</Link>
      </Button>
    </div>
  );
}

export function ChannelsList() {
  const q = useProductions();
  const items = React.useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const channels: ProductionSummaryDTO[] = items.filter((p) => p.streamStatus === "live" || p.streamStatus === "ended");
  const live = channels.filter((p) => p.streamStatus === "live");
  const ended = channels.filter((p) => p.streamStatus === "ended");

  return (
    <div className="mx-auto w-full max-w-[1600px] px-4 py-6 md:px-6 md:py-8">
      <PageHead
        title="Channels"
        sub={channels.length ? `${live.length} on air, ${ended.length} ended` : "Your productions as channels people can watch."}
        action={
          <Button variant="outline" asChild>
            <Link href="/app/director">All productions</Link>
          </Button>
        }
      />
      {q.isPending ? (
        <Grid>
          {Array.from({ length: 3 }, (_, i) => (
            <ProductionTileSkeleton key={i} />
          ))}
        </Grid>
      ) : q.isError ? (
        <ErrorBlock error={q.error} onRetry={() => void q.refetch()} what="channels" />
      ) : channels.length === 0 ? (
        <EmptyChannel />
      ) : (
        <div className="space-y-10">
          {live.length ? (
            <section aria-labelledby="ch-live">
              <h2 id="ch-live" className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-fg">
                <span className="tally-dot is-live size-2" aria-hidden /> On air
              </h2>
              <Grid>
                {live.map((p) => (
                  <ProductionTile key={p.id} p={p} href={`/watch/${p.publicSlug ?? p.id}`} variant="watch" />
                ))}
              </Grid>
            </section>
          ) : null}
          {ended.length ? (
            <section aria-labelledby="ch-ended">
              <h2 id="ch-ended" className="mb-3 text-[13px] font-semibold text-muted">
                Ended
              </h2>
              <Grid>
                {ended.map((p) => (
                  <ProductionTile key={p.id} p={p} href={`/watch/${p.publicSlug ?? p.id}`} variant="watch" />
                ))}
              </Grid>
            </section>
          ) : null}
          {q.hasNextPage ? (
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>
                Load more
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
