import { z } from "zod";
import { timelineSchema } from "@/lib/timeline/schema";
import { getTimelineForUser, toTimelineDTO, updateTimeline } from "@/server/editor";
import { json, parseBody, route } from "@/server/http";

const updateBody = z.object({
  data: timelineSchema,
  /** The version the edit is based on; a stale version answers 409 `version_conflict`. */
  version: z.number().int().min(1).optional(),
  name: z.string().trim().min(1).max(200).optional(),
});

/** GET /api/v1/timelines/:id → TimelineDTO (with signed URLs for every referenced asset). */
export const GET = route<{ id: string }>(async (_req, { params, principal }) => {
  const row = await getTimelineForUser(params.id, principal.user.id);
  return json(await toTimelineDTO(row));
});

/** PUT /api/v1/timelines/:id {data, version, name?} → TimelineDTO (version + 1). */
export const PUT = route<{ id: string }>(async (req, { params, principal }) => {
  const body = await parseBody(req, updateBody);
  const row = await updateTimeline(params.id, principal.user.id, body.data, body.version, { name: body.name });
  return json(await toTimelineDTO(row));
});
