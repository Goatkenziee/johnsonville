import { json, route } from "@/server/http";
import { resumeProduction } from "@/server/director";

/** POST /api/v1/productions/:id/resume */
export const POST = route<{ id: string }>(async (_req, { params, principal }) => {
  await resumeProduction(params.id, principal.user.id);
  return json({ ok: true });
});
