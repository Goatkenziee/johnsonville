"use client";
import Link from "next/link";
import { Bell } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Popover, PopoverContent, PopoverTrigger, Skeleton } from "@/components/ui";
import { api, qk } from "@/lib/api/client";
import { cn, relativeTime } from "@/lib/utils";

export function NotificationsBell({ className }: { className?: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: qk.notifications, queryFn: () => api.notifications(), retry: false, staleTime: 30_000 });
  const items = q.data?.items ?? [];
  const unread = items.filter((n) => !n.readAt).length;
  const markRead = useMutation({
    mutationFn: () => api.markNotificationsRead(),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.notifications }),
  });

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn("relative grid size-9 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg", className)}
          aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        >
          <Bell className="size-[18px]" strokeWidth={1.6} />
          {unread ? <span aria-hidden className="absolute right-2 top-2 size-2 rounded-full bg-fg ring-2 ring-background" /> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,360px)] p-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <p className="text-sm font-semibold">Notifications</p>
          {unread ? (
            <button type="button" className="text-xs text-muted hover:text-fg" onClick={() => markRead.mutate()} disabled={markRead.isPending}>
              Mark all as read
            </button>
          ) : null}
        </div>
        {q.isLoading ? (
          <div className="grid gap-2 p-4">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ) : q.isError ? (
          <p className="px-4 py-6 text-sm text-muted">Notifications aren&rsquo;t available right now. Finished takes and episodes still show in the job tray.</p>
        ) : items.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted">Nothing new. We&rsquo;ll tell you when a film needs your approval or an episode goes on air.</p>
        ) : (
          <ul className="max-h-[60vh] overflow-y-auto py-1">
            {items.slice(0, 12).map((n) => {
              const body = (
                <>
                  <span className="flex items-start gap-2">
                    {!n.readAt ? <span aria-label="Unread" className="mt-1.5 size-1.5 flex-none rounded-full bg-fg" /> : <span className="w-1.5 flex-none" />}
                    <span className="min-w-0">
                      <span className="block text-[13px] font-semibold">{n.title}</span>
                      {n.body ? <span className="block text-[13px] text-muted">{n.body}</span> : null}
                      <span className="block text-xs text-subtle">{relativeTime(n.createdAt)}</span>
                    </span>
                  </span>
                </>
              );
              return (
                <li key={n.id}>
                  {n.href ? (
                    <Link href={n.href} className="block px-4 py-2.5 hover:bg-elevated-2">
                      {body}
                    </Link>
                  ) : (
                    <div className="px-4 py-2.5">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="border-t border-border px-4 py-2.5">
          <Link href="/app/notifications" className="text-[13px] text-muted hover:text-fg">
            See all notifications
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
