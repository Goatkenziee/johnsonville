import { z } from "zod";
import { json, notFound, parseBody, publicRoute, route } from "@/server/http";
import { deleteProduction, getProductionState, updateProductionDetails } from "@/server/director";
import type { ProductionStateDTO } from "@/lib/api/types";

type Params = { id: string };

/** GET /api/v1/productions/:id — full studio state (owner, or read-only for public productions). */
export const GET = publicRoute<Params>(async (_req, { params, principal }) => {
  const state: ProductionStateDTO | null = await getProductionState(params.id, principal?.user.id ?? null);
  if (!state) throw notFound("Production");
  return json(state, { headers: { "cache-control": "no-store" } });
});

const patchSchema = z
  .object({
    title: z.string().min(1).max(200).optional(),
    isPublic: z.boolean().optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
    budgetCredits: z.number().int().min(0).nullable().optional(),
    maxEpisodes: z.number().int().min(1).max(1000).nullable().optional(),
  })
  .strict();

/** PATCH /api/v1/productions/:id {title?, isPublic?, settings?, budgetCredits?, maxEpisodes?} */
export const PATCH = route<Params>(async (req, { params, principal }) => {
  const patch = await parseBody(req, patchSchema);
  return json(await updateProductionDetails(params.id, principal.user.id, patch));
});

/** DELETE /api/v1/productions/:id — cancels all work, removes the channel and the production. */
export const DELETE = route<Params>(async (_req, { params, principal }) => {
  await deleteProduction(params.id, principal.user.id);
  return json({ ok: true });
});
