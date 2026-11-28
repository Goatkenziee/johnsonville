import "server-only";
/**
 * Cursor pagination by `createdAt` (the API contract: `?cursor=<iso>&limit=`).
 *
 * Postgres keeps microseconds but JS dates (and therefore cursors) only milliseconds, so a
 * naive `created_at < cursor` can skip rows that share the boundary millisecond. Pages
 * therefore never end inside a millisecond group: rows of a group that would be split are
 * deferred to the next page (or, in the pathological case of a whole page sharing one
 * millisecond, the full group is returned).
 */

export interface CreatedAtRange {
  /** Exclusive upper bound (rows strictly older than this). */
  before: Date | null;
  /** Inclusive lower bound (only used to fetch one millisecond group). */
  from?: Date;
  /** Max rows; null = unbounded. */
  limit: number | null;
}

export async function paginateByCreatedAt<T extends { createdAt: Date }>(
  limit: number,
  cursor: Date | null,
  fetch: (range: CreatedAtRange) => PromiseLike<T[]>,
): Promise<{ items: T[]; nextCursor: string | null }> {
  const size = Math.max(1, Math.floor(limit));
  const rows = await fetch({ before: cursor, limit: size + 1 });
  if (rows.length <= size) return { items: rows, nextCursor: null };

  const ms = (r: T) => r.createdAt.getTime();
  const boundary = ms(rows[size - 1]!);
  if (ms(rows[size]!) !== boundary) {
    return { items: rows.slice(0, size), nextCursor: new Date(boundary).toISOString() };
  }
  // The page would split a millisecond group: end the page before the group.
  let end = size - 1;
  while (end >= 0 && ms(rows[end]!) === boundary) end--;
  if (end >= 0) {
    return { items: rows.slice(0, end + 1), nextCursor: new Date(ms(rows[end]!)).toISOString() };
  }
  // Every row shares one millisecond: return the whole group in one page.
  const group = await fetch({ before: new Date(boundary + 1), from: new Date(boundary), limit: null });
  return { items: group, nextCursor: new Date(boundary).toISOString() };
}
