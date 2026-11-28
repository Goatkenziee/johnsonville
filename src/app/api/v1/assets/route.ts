import { z } from "zod";
import { json, pageParams, parseQuery, route } from "@/server/http";
import { listAssets } from "@/server/assets";
import type { AssetDTO, Paginated } from "@/lib/api/types";

const querySchema = z.object({
  kind: z.enum(["image", "video", "audio", "subtitle", "document"]).optional(),
  source: z.enum(["upload", "generation", "render", "derived", "import", "system"]).optional(),
  projectId: z.string().min(1).optional(),
  generationId: z.string().min(1).optional(),
  cursor: z.string().optional(),
  limit: z.string().optional(),
});

/** GET /api/v1/assets?kind=&source=&projectId=&cursor=&limit= — the user's library. */
export const GET = route(async (req, { principal }) => {
  const q = parseQuery(req, querySchema);
  const { limit, cursor } = pageParams(req);
  const page: Paginated<AssetDTO> = await listAssets(principal.user.id, {
    kind: q.kind,
    source: q.source,
    projectId: q.projectId,
    generationId: q.generationId,
    limit,
    cursor,
  });
  return json(page, { headers: { "cache-control": "no-store" } });
});
