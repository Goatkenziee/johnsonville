import { z } from "zod";
import { listRenders, toRenderDTOs } from "@/server/editor";
import { json, parseQuery, route } from "@/server/http";

const listQuery = z.object({
  timelineId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** GET /api/v1/renders?timelineId=&limit= → RenderDTO[] (newest first). */
export const GET = route(async (req, { principal }) => {
  const q = parseQuery(req, listQuery);
  const rows = await listRenders(principal.user.id, q);
  return json(await toRenderDTOs(rows));
});
