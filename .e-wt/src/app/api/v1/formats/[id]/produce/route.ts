import { badRequest, json, route } from "@/server/http";
import { createProduction } from "@/server/director";
import { toProductionSummaries } from "@/server/director/dto";
import { requireFormat } from "@/server/formats";
import { formatTargetSeconds } from "@/lib/director/format";
import { createProductionSchema } from "@/lib/director/schema";

type Params = { id: string };

/**
 * POST /api/v1/formats/:id/produce {prompt, ...CreateProductionInput overrides} — start a
 * production that follows the format. Unless overridden, the aspect ratio and episode length
 * come from the format. 201 ProductionSummaryDTO.
 */
export const POST = route<Params>(async (req, { params, principal }) => {
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("Send a JSON object with at least a prompt");
  const raw = body as Record<string, unknown>;
  const format = await requireFormat(params.id, principal.user.id);
  const input = createProductionSchema.parse({
    aspectRatio: format.spec.aspectRatio,
    targetEpisodeSeconds: formatTargetSeconds(format.spec),
    ...raw,
    formatId: format.id,
  } satisfies Record<string, unknown>);
  const row = await createProduction(principal.user.id, input);
  const [dto] = await toProductionSummaries([row]);
  return json(dto, { status: 201 });
});

