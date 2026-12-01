import { z } from "zod";
import { json, notFound, parseBody, publicRoute, route } from "@/server/http";
import { getGenerationDTO, toGenerationDTO } from "@/server/generation";
import { deleteGeneration, updateGeneration } from "@/server/generation/manage";
import type { GenerationDTO } from "@/lib/api/types";

type Params = { id: string };

/** GET /api/v1/generations/:id — owner, or anyone for a public generation. */
export const GET = publicRoute<Params>(async (_req, { params, principal }) => {
  const dto: GenerationDTO | null = await getGenerationDTO(params.id, principal?.user.id);
  if (!dto) throw notFound("Generation");
  return json(dto, { headers: { "cache-control": "no-store" } });
});

const patchSchema = z
  .object({
    isPublic: z.boolean().optional(),
    projectId: z.string().min(1).nullable().optional(),
  })
  .strict();

/** PATCH /api/v1/generations/:id {isPublic?, projectId?} */
export const PATCH = route<Params>(async (req, { params, principal }) => {
  const patch = await parseBody(req, patchSchema);
  const row = await updateGeneration(params.id, principal.user.id, patch);
  return json(await toGenerationDTO(row));
});

/** DELETE /api/v1/generations/:id — removes the generation and its output files. */
export const DELETE = route<Params>(async (_req, { params, principal }) => {
  await deleteGeneration(params.id, principal.user.id);
  return json({ ok: true });
});
