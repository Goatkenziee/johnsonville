import { json, route } from "@/server/http";
import { stopProduction } from "@/server/director";

/** POST /api/v1/productions/:id/stop */
export const POST = route<{ id: string }>(async (_req, { params, principal }) => {
  await stopProduction(params.id, principal.user.id);
  return json({ ok: true });
});
