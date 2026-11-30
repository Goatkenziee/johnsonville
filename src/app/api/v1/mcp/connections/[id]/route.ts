import { json, parseBody, route } from "@/server/http";
import { deleteConnection, getOwnedConnection, toConnectionDTO, updateConnection, updateConnectionSchema } from "@/server/mcp";

type P = { id: string };

/** GET /api/v1/mcp/connections/:id */
export const GET = route<P>(async (_req, { params, principal }) => json(toConnectionDTO(await getOwnedConnection(principal.user.id, params.id))));

/** PATCH /api/v1/mcp/connections/:id `{name?, useForGeneration?, bearerToken?}` */
export const PATCH = route<P>(async (req, { params, principal }) => {
  const body = await parseBody(req, updateConnectionSchema);
  return json(await updateConnection(principal.user.id, params.id, body));
});

/** DELETE /api/v1/mcp/connections/:id */
export const DELETE = route<P>(async (_req, { params, principal }) => {
  await deleteConnection(principal.user.id, params.id);
  return json({ ok: true });
});
