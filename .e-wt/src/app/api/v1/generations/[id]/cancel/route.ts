import { json, route } from "@/server/http";
import { cancelGeneration } from "@/server/generation";

/** POST /api/v1/generations/:id/cancel — stop a queued/running generation and refund it. */
export const POST = route<{ id: string }>(async (_req, { params, principal }) => {
  await cancelGeneration(params.id, principal.user.id);
  return json({ ok: true });
});
