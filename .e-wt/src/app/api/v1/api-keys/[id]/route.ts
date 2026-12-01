import { json, notFound, route } from "@/server/http";
import { listApiKeys, revokeApiKey } from "@/server/apikeys";

/** DELETE /api/v1/api-keys/:id — revoke a key (it stops working immediately). */
export const DELETE = route<{ id: string }>(async (_req, { principal, params }) => {
  const keys = await listApiKeys(principal.user.id);
  if (!keys.some((k) => k.id === params.id)) throw notFound("API key");
  await revokeApiKey(principal.user.id, params.id);
  return json({ ok: true });
});
