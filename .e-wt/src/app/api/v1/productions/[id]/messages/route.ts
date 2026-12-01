import { json, parseBody, publicRoute, route } from "@/server/http";
import { getProductionMessages, postSteer } from "@/server/director";
import { toMessageDTO } from "@/server/director/dto";
import { steerSchema } from "@/lib/director/schema";
import type { ProductionMessageDTO } from "@/lib/api/types";

type Params = { id: string };

/** GET /api/v1/productions/:id/messages?limit= — the studio chat / activity log (oldest first). */
export const GET = publicRoute<Params>(async (req, { params, principal }) => {
  const limit = Number(new URL(req.url).searchParams.get("limit") ?? 200) || 200;
  const messages: ProductionMessageDTO[] = await getProductionMessages(params.id, principal?.user.id ?? null, limit);
  return json(messages, { headers: { "cache-control": "no-store" } });
});

/** POST /api/v1/productions/:id/messages {message, scope?} — steer the production. */
export const POST = route<Params>(async (req, { params, principal }) => {
  const body = await parseBody(req, steerSchema);
  const row = await postSteer(params.id, principal.user.id, body.message, body.scope);
  return json(toMessageDTO(row) satisfies ProductionMessageDTO, { status: 201 });
});
