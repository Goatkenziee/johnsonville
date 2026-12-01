import { z } from "zod";
import { json, pageParams, parseBody, parseQuery, route } from "@/server/http";
import { createGeneration, listGenerations, toGenerationDTO } from "@/server/generation";
import { TASK_KINDS, createGenerationSchema } from "@/lib/types/generation";
import type { GenerationDTO, Paginated } from "@/lib/api/types";

/** POST /api/v1/generations — start a generation (201 GenerationDTO). */
export const POST = route(async (req, { principal }) => {
  const input = await parseBody(req, createGenerationSchema);
  // `Idempotency-Key` header works like the body field (body wins).
  const headerKey = req.headers.get("idempotency-key")?.trim();
  if (!input.idempotencyKey && headerKey) input.idempotencyKey = headerKey.slice(0, 200);
  const row = await createGeneration(principal.user.id, input);
  const dto: GenerationDTO = await toGenerationDTO(row);
  return json(dto, { status: 201 });
});

const listQuery = z.object({
  modality: z.enum(["image", "video", "audio"]).optional(),
  kind: z.enum(TASK_KINDS).optional(),
  projectId: z.string().min(1).optional(),
  productionId: z.string().min(1).optional(),
  status: z.enum(["queued", "running", "succeeded", "failed", "canceled"]).optional(),
  excludeProductions: z.enum(["true", "false", "1", "0"]).optional(),
  cursor: z.string().optional(),
  limit: z.string().optional(),
});

/** GET /api/v1/generations?modality=&kind=&projectId=&cursor=&limit= — the user's history. */
export const GET = route(async (req, { principal }) => {
  const q = parseQuery(req, listQuery);
  const { limit, cursor } = pageParams(req);
  const page: Paginated<GenerationDTO> = await listGenerations(principal.user.id, {
    modality: q.modality,
    kind: q.kind,
    projectId: q.projectId,
    productionId: q.productionId,
    status: q.status,
    excludeProductions: q.excludeProductions === "true" || q.excludeProductions === "1",
    limit,
    cursor,
  });
  return json(page, { headers: { "cache-control": "no-store" } });
});
