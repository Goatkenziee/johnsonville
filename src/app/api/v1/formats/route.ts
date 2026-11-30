import { json, pageParams, parseBody, route } from "@/server/http";
import { createFormat, listFormats, toFormatDTO } from "@/server/formats";
import { createFormatSchema } from "@/lib/director/format";
import type { FormatDTO, Paginated } from "@/lib/api/types";

/** GET /api/v1/formats?cursor=&limit= — your formats and public ones, plus the built-in library on the first page. */
export const GET = route(async (req, { principal }) => {
  const { limit, cursor } = pageParams(req);
  const page: Paginated<FormatDTO> = await listFormats(principal.user.id, { limit, cursor });
  return json(page, { headers: { "cache-control": "no-store" } });
});

/** POST /api/v1/formats {url?, assetId?, notes?, name?, libraryId?} — learn a format from a reference (201 FormatDTO, status "analyzing"). */
export const POST = route(async (req, { principal }) => {
  const input = await parseBody(req, createFormatSchema);
  const row = await createFormat({ userId: principal.user.id, ...input });
  return json(toFormatDTO(row, principal.user.id) satisfies FormatDTO, { status: 201 });
});
