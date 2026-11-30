import { json, parseBody, route } from "@/server/http";
import { deleteCredential, getCredential, saveCredential, saveCredentialSchema } from "@/server/credentials";

type P = { provider: string };

/** GET /api/v1/credentials/:provider — one provider's key status. */
export const GET = route<P>(async (_req, { params, principal }) => json(await getCredential(principal.user.id, params.provider)));

/** PUT /api/v1/credentials/:provider `{fields}` — save the caller's own key (encrypted at rest). */
export const PUT = route<P>(async (req, { params, principal }) => {
  const body = await parseBody(req, saveCredentialSchema);
  return json(await saveCredential(principal.user.id, params.provider, body));
});

/** DELETE /api/v1/credentials/:provider — forget the caller's key. */
export const DELETE = route<P>(async (_req, { params, principal }) => {
  await deleteCredential(principal.user.id, params.provider);
  return json({ ok: true });
});
