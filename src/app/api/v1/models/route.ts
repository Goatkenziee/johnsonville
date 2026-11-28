import { z } from "zod";
import { json, parseQuery, publicRoute } from "@/server/http";
import { listModelSummaries } from "@/server/generation/catalog";
import { TASK_KINDS } from "@/lib/types/generation";
import type { ModelSummaryDTO } from "@/lib/api/types";

const querySchema = z.object({
  kind: z.enum(TASK_KINDS).optional(),
  modality: z.enum(["image", "video", "audio", "text"]).optional(),
});

/**
 * GET /api/v1/models?kind=&modality= — the model catalog with per-viewer availability
 * (signed-out visitors see platform availability).
 */
export const GET = publicRoute(async (req, { principal }) => {
  const q = parseQuery(req, querySchema);
  const models: ModelSummaryDTO[] = await listModelSummaries(principal?.user.id ?? null, q);
  return json({ models }, { headers: { "cache-control": "private, max-age=30" } });
});
