import { z } from "zod";
import { json, parseBody, route } from "@/server/http";
import { enqueuePreviews, getPreviewMap, previewTargets } from "@/server/previews";

/** GET /api/v1/admin/previews — every preview target and whether it is rendered (and how). */
export const GET = route(
  async () => {
    const map = await getPreviewMap();
    const targets = previewTargets().map((t) => ({ ...t, rendered: !!map[t.id], mock: map[t.id]?.mock ?? null, updatedAt: map[t.id]?.updatedAt ?? null, modelIds: map[t.id]?.modelIds ?? [] }));
    return json({ targets });
  },
  { admin: true },
);

const bodySchema = z.object({
  only: z.array(z.string()).max(200).optional(),
  force: z.boolean().default(false),
});

/**
 * POST /api/v1/admin/previews {only?, force?} — render style / camera / effect previews with
 * the best configured models (billed to the calling admin; mock cards without keys). 202 {jobId}.
 */
export const POST = route(
  async (req, { principal }) => {
    const body = await parseBody(req, bodySchema);
    const job = await enqueuePreviews({ userId: principal.user.id, only: body.only, force: body.force });
    return json({ jobId: job.id, targets: body.only?.length ?? previewTargets().length }, { status: 202 });
  },
  { admin: true },
);
