import { json, notFound, parseBody, publicRoute, route } from "@/server/http";
import { deleteFormat, getFormatDTO, toFormatDTO, updateFormat } from "@/server/formats";
import { updateFormatSchema } from "@/lib/director/format";

type Params = { id: string };

/** GET /api/v1/formats/:id — own, public or built-in (`builtin:<slug>`) format. */
export const GET = publicRoute<Params>(async (_req, { params, principal }) => {
  const dto = await getFormatDTO(params.id, principal?.user.id ?? null);
  if (!dto) throw notFound("Format");
  return json(dto, { headers: { "cache-control": "no-store" } });
});

/** PATCH /api/v1/formats/:id {name?, description?, isPublic?, spec?: Partial<FormatSpec>} */
export const PATCH = route<Params>(async (req, { params, principal }) => {
  const patch = await parseBody(req, updateFormatSchema);
  const row = await updateFormat(params.id, principal.user.id, patch);
  return json(toFormatDTO(row, principal.user.id));
});

/** DELETE /api/v1/formats/:id */
export const DELETE = route<Params>(async (_req, { params, principal }) => {
  await deleteFormat(params.id, principal.user.id);
  return json({ ok: true });
});
