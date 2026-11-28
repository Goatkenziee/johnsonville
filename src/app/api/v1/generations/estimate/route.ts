import { z } from "zod";
import { json, parseBody, route } from "@/server/http";
import { estimateGenerationCost } from "@/server/generation";
import { TASK_KINDS, generationParamsSchema } from "@/lib/types/generation";
import type { EstimateDTO } from "@/lib/api/types";

const bodySchema = z.object({
  kind: z.enum(TASK_KINDS),
  modelId: z.string().min(1),
  params: generationParamsSchema.default({}),
});

/** POST /api/v1/generations/estimate — credits a request would cost for this user. */
export const POST = route(async (req, { principal }) => {
  const body = await parseBody(req, bodySchema);
  const estimate: EstimateDTO = await estimateGenerationCost(principal.user.id, body);
  return json(estimate, { headers: { "cache-control": "no-store" } });
});
