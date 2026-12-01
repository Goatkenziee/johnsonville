import { and, desc, eq, gte, lt } from "drizzle-orm";
import { db } from "@/server/db";
import { creditTransactions } from "@/server/db/schema";
import { json, pageParams, route } from "@/server/http";
import { paginateByCreatedAt } from "@/server/assets/pagination";
import type { CreditTransactionDTO, Paginated } from "@/lib/api/types";

/** GET /api/v1/credits/transactions?cursor=&limit= — the wallet ledger, newest first. */
export const GET = route(async (req, { principal }) => {
  const { limit, cursor } = pageParams(req);
  const userId = principal.user.id;
  const page = await paginateByCreatedAt(limit, cursor, (range) => {
    const query = db
      .select()
      .from(creditTransactions)
      .where(
        and(
          eq(creditTransactions.userId, userId),
          range.before ? lt(creditTransactions.createdAt, range.before) : undefined,
          range.from ? gte(creditTransactions.createdAt, range.from) : undefined,
        ),
      )
      .orderBy(desc(creditTransactions.createdAt), desc(creditTransactions.id));
    return range.limit === null ? query : query.limit(range.limit);
  });
  const body: Paginated<CreditTransactionDTO> = {
    items: page.items.map((t) => ({
      id: t.id,
      delta: t.delta,
      balanceAfter: t.balanceAfter,
      reason: t.reason,
      refType: t.refType,
      refId: t.refId,
      note: t.note,
      createdAt: t.createdAt.toISOString(),
    })),
    nextCursor: page.nextCursor,
  };
  return json(body, { headers: { "cache-control": "no-store" } });
});
