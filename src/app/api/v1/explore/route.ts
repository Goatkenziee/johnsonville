import { z } from "zod";
import { json, pageParams, parseQuery, publicRoute } from "@/server/http";
import { listPublicGenerations } from "@/server/generation";
import type { GenerationDTO, Paginated } from "@/lib/api/types";

const querySchema = z.object({
  modality: z.enum(["image", "video"]).optional(),
  modelId: z.string().min(1).optional(),
  cursor: z.string().optional(),
  limit: z.string().optional(),
});

/** GET /api/v1/explore?modality=&modelId=&cursor= — the public community feed. */
export const GET = publicRoute(async (req, { principal }) => {
  const q = parseQuery(req, querySchema);
  const { limit, cursor } = pageParams(req, 60);
  const page: Paginated<GenerationDTO> = await listPublicGenerations({
    modality: q.modality,
    modelId: q.modelId,
    limit,
    cursor,
    viewerId: principal?.user.id,
  });
  return json(page, { headers: { "cache-control": principal ? "private, no-store" : "public, max-age=30" } });
});
