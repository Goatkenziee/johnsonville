import { z } from "zod";
import { timelineSchema } from "@/lib/timeline/schema";
import { createTimeline, listTimelines, toTimelineDTO, toTimelineDTOs } from "@/server/editor";
import { json, parseBody, parseQuery, route } from "@/server/http";

const listQuery = z.object({
  productionId: z.string().min(1).optional(),
  episodeId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const createBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  data: timelineSchema,
  productionId: z.string().min(1).optional(),
  episodeId: z.string().min(1).optional(),
});

/** GET /api/v1/timelines?productionId=&episodeId=&limit= → TimelineDTO[] (most recently edited first). */
export const GET = route(async (req, { principal }) => {
  const q = parseQuery(req, listQuery);
  const rows = await listTimelines(principal.user.id, q);
  return json(await toTimelineDTOs(rows));
});

/** POST /api/v1/timelines {name?, data, productionId?, episodeId?} → 201 TimelineDTO. */
export const POST = route(async (req, { principal }) => {
  const body = await parseBody(req, createBody);
  const row = await createTimeline(principal.user.id, body.data, {
    name: body.name,
    productionId: body.productionId,
    episodeId: body.episodeId,
  });
  return json(await toTimelineDTO(row), { status: 201 });
});
