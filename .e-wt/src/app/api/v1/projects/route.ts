import { json, parseBody, route } from "@/server/http";
import { createProject, createProjectSchema, listProjects } from "@/server/projects";

/** GET /api/v1/projects — ProjectDTO[] (newest activity first). */
export const GET = route(async (_req, { principal }) => {
  return json(await listProjects(principal.user.id), { headers: { "cache-control": "no-store" } });
});

/** POST /api/v1/projects `{name, description?}` — 201 ProjectDTO. */
export const POST = route(async (req, { principal }) => {
  const body = await parseBody(req, createProjectSchema);
  return json(await createProject(principal.user.id, body), { status: 201 });
});
