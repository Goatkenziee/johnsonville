import { json, parseBody, route } from "@/server/http";
import { deleteProject, getProject, updateProject, updateProjectSchema } from "@/server/projects";

type P = { id: string };

/** GET /api/v1/projects/:id — ProjectDTO. */
export const GET = route<P>(async (_req, { principal, params }) => {
  return json(await getProject(principal.user.id, params.id));
});

/** PATCH /api/v1/projects/:id `{name?, description?, coverAssetId?}` — ProjectDTO. */
export const PATCH = route<P>(async (req, { principal, params }) => {
  const body = await parseBody(req, updateProjectSchema);
  return json(await updateProject(principal.user.id, params.id, body));
});

/** DELETE /api/v1/projects/:id — `{ok}` (assets stay in the library). */
export const DELETE = route<P>(async (_req, { principal, params }) => {
  await deleteProject(principal.user.id, params.id);
  return json({ ok: true });
});
