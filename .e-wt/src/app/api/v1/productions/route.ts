import { json, pageParams, parseBody, route } from "@/server/http";
import { createProduction, listProductions } from "@/server/director";
import { toProductionSummaries } from "@/server/director/dto";
import { createProductionSchema } from "@/lib/director/schema";
import type { Paginated, ProductionSummaryDTO } from "@/lib/api/types";

/** POST /api/v1/productions — start an autonomous production (201 ProductionSummaryDTO). */
export const POST = route(async (req, { principal }) => {
  const input = await parseBody(req, createProductionSchema);
  const row = await createProduction(principal.user.id, input);
  const [dto] = await toProductionSummaries([row]);
  return json(dto satisfies ProductionSummaryDTO | undefined, { status: 201 });
});

/** GET /api/v1/productions?cursor=&limit= — the user's productions, newest first. */
export const GET = route(async (req, { principal }) => {
  const { limit, cursor } = pageParams(req);
  const page: Paginated<ProductionSummaryDTO> = await listProductions(principal.user.id, { limit, cursor });
  return json(page, { headers: { "cache-control": "no-store" } });
});
