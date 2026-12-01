import "server-only";
import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { notifications } from "@/server/db/schema";
import { publish } from "@/server/events/bus";
import { paginateByCreatedAt } from "@/server/assets/pagination";
import { newId } from "@/lib/ids";
import type { NotificationDTO, Paginated } from "@/lib/api/types";

/**
 * In-app notifications (bell + /app/notifications). `notify()` is the one way to create
 * one: it persists the row and publishes a `notification` event so open tabs update live.
 */
export interface NotifyInput {
  /** Machine-readable type, e.g. "generation.failed", "production.published", "billing.purchase". */
  type: string;
  title: string;
  body?: string | null;
  /** In-app link (relative path) opened when the notification is clicked. */
  href?: string | null;
}

type NotificationRow = typeof notifications.$inferSelect;

export function toNotificationDTO(row: NotificationRow): NotificationDTO {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    href: row.href,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Only allow in-app relative links (no `javascript:` / off-site redirects from stored data). */
function safeHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const h = href.trim();
  return h.startsWith("/") && !h.startsWith("//") ? h.slice(0, 500) : null;
}

export async function notify(userId: string, input: NotifyInput): Promise<NotificationDTO> {
  const [row] = await db
    .insert(notifications)
    .values({
      id: newId("ntf"),
      userId,
      type: input.type.slice(0, 100),
      title: input.title.slice(0, 300),
      body: input.body ? input.body.slice(0, 2000) : null,
      href: safeHref(input.href),
    })
    .returning();
  const dto = toNotificationDTO(row!);
  publish({ type: "notification", userId, id: dto.id, data: { type: dto.type, title: dto.title, href: dto.href } });
  return dto;
}

/** Best-effort variant for pipelines: never throws (a failed notification must not fail a job). */
export async function notifySafe(userId: string, input: NotifyInput): Promise<void> {
  try {
    await notify(userId, input);
  } catch (err) {
    console.error("[notifications] notify failed", err);
  }
}

export async function listNotifications(
  userId: string,
  q: { limit?: number; cursor?: Date | null; unreadOnly?: boolean } = {},
): Promise<Paginated<NotificationDTO> & { unread: number }> {
  const page = await paginateByCreatedAt(q.limit ?? 30, q.cursor ?? null, (range) => {
    const where = and(
      eq(notifications.userId, userId),
      q.unreadOnly ? isNull(notifications.readAt) : undefined,
      range.before ? lt(notifications.createdAt, range.before) : undefined,
      range.from ? gte(notifications.createdAt, range.from) : undefined,
    );
    const query = db.select().from(notifications).where(where).orderBy(desc(notifications.createdAt), desc(notifications.id));
    return range.limit === null ? query : query.limit(range.limit);
  });
  return { items: page.items.map(toNotificationDTO), nextCursor: page.nextCursor, unread: await unreadCount(userId) };
}

export async function unreadCount(userId: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return Number(r?.n ?? 0);
}

/** Mark the given notifications (or all of the user's unread ones) as read. Returns how many changed. */
export async function markNotificationsRead(userId: string, ids?: string[]): Promise<number> {
  if (ids && ids.length === 0) return 0;
  const changed = await db
    .update(notifications)
    .set({ readAt: sql`now()` })
    .where(
      and(
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
        ids ? inArray(notifications.id, ids) : undefined,
      ),
    )
    .returning({ id: notifications.id });
  if (changed.length) publish({ type: "notification", userId, data: { read: changed.length } });
  return changed.length;
}
