"use client";
/** /app/notifications: inbox with mark read. */
import * as React from "react";
import Link from "next/link";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui";
import { PageFrame, QueryState } from "@/components/tools/kit";
import { api, qk } from "@/lib/api/client";
import type { NotificationDTO } from "@/lib/api/types";
import { cn, relativeTime } from "@/lib/utils";

export function NotificationsView() {
  const qc = useQueryClient();
  const sentinel = React.useRef<HTMLDivElement>(null);
  const q = useInfiniteQuery({
    queryKey: qk.notifications,
    queryFn: ({ pageParam }) => api.notifications(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.nextCursor ?? undefined,
    retry: false,
  });
  const read = useMutation({ mutationFn: (ids?: string[]) => api.markNotificationsRead(ids), onSuccess: () => void qc.invalidateQueries({ queryKey: qk.notifications }) });
  React.useEffect(() => {
    const el = sentinel.current;
    if (!el || !q.hasNextPage) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && !q.isFetchingNextPage && void q.fetchNextPage(), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [q]);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = items.filter((n) => !n.readAt);
  return (
    <PageFrame
      title="Notifications"
      lede="Finished films, failed generations and low credit warnings."
      actions={
        <Button size="sm" variant="outline" disabled={!unread.length || read.isPending} onClick={() => read.mutate(undefined)}>
          <CheckCheck /> Mark all read
        </Button>
      }
      width="max-w-3xl"
    >
      {q.isLoading ? (
        <QueryState loading rows={5} />
      ) : q.isError ? (
        <QueryState error={q.error} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <div className="grid min-h-[280px] place-items-center rounded-[6px] border border-border bg-surface/40 text-center">
          <div className="grid max-w-xs justify-items-center gap-2 px-4">
            <Bell className="size-5 text-subtle" aria-hidden />
            <p className="font-semibold">You&apos;re all caught up</p>
            <p className="text-sm text-muted">We&apos;ll tell you here when an episode is ready or something needs your approval.</p>
            <Button asChild size="sm" variant="secondary" className="mt-2">
              <Link href="/app/director/new">Start a film</Link>
            </Button>
          </div>
        </div>
      ) : (
        <ul className="grid gap-px overflow-hidden rounded-[6px] border border-border bg-border">
          {items.map((n) => (
            <li key={n.id}>
              <Row n={n} onRead={() => !n.readAt && read.mutate([n.id])} />
            </li>
          ))}
        </ul>
      )}
      <div ref={sentinel} aria-hidden className="h-px" />
    </PageFrame>
  );
}

function Row({ n, onRead }: { n: NotificationDTO; onRead: () => void }) {
  const inner = (
    <>
      <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-grade")} aria-label={n.readAt ? undefined : "Unread"} />
      <span className="min-w-0 flex-1">
        <span className={cn("block text-[14px]", n.readAt ? "text-muted" : "font-semibold text-fg")}>{n.title}</span>
        {n.body ? <span className="block text-[13px] text-muted">{n.body}</span> : null}
      </span>
      <span className="shrink-0 text-xs text-subtle">{relativeTime(n.createdAt)}</span>
    </>
  );
  const cls = "flex items-start gap-3 bg-surface px-4 py-3.5 text-left transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  return n.href ? (
    <Link href={n.href} onClick={onRead} className={cls}>
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={onRead} className={cn(cls, "w-full")}>
      {inner}
    </button>
  );
}
