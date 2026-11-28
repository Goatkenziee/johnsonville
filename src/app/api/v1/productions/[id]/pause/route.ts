import { json, route } from "@/server/http";
import { pauseProduction } from "@/server/director";

/** POST /api/v1/productions/:id/pause */
export const POST = route<{ id: string }>(async (_req, { params, principal }) => {
  await pauseProduction(params.id, principal.user.id);
  return json({ ok: true });
});
