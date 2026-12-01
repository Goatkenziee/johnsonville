import { json, notFound, publicRoute } from "@/server/http";
import { getWatchState } from "@/server/director";
import type { ProductionStateDTO } from "@/lib/api/types";

/** GET /api/v1/watch/:slugOrId — public, read-only production state (isOwner false). */
export const GET = publicRoute<{ id: string }>(async (_req, { params, principal }) => {
  const state: ProductionStateDTO | null = await getWatchState(params.id, principal?.user.id ?? null);
  if (!state) throw notFound("Production");
  return json(state, { headers: { "cache-control": "no-store" } });
});
