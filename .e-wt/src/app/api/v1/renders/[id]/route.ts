import { getRenderForUser, toRenderDTO } from "@/server/editor";
import { json, route } from "@/server/http";

/** GET /api/v1/renders/:id → RenderDTO. */
export const GET = route<{ id: string }>(async (_req, { params, principal }) => {
  const row = await getRenderForUser(params.id, principal.user.id);
  return json(await toRenderDTO(row));
});
