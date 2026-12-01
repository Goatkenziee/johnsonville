import { json, parseBody, route } from "@/server/http";
import { deleteCharacter, getCharacter, updateCharacter, updateCharacterSchema } from "@/server/characters";

type P = { id: string };

/** GET /api/v1/characters/:id — CharacterDTO. */
export const GET = route<P>(async (_req, { principal, params }) => {
  return json(await getCharacter(principal.user.id, params.id), { headers: { "cache-control": "no-store" } });
});

/** PATCH /api/v1/characters/:id — partial update, CharacterDTO. */
export const PATCH = route<P>(async (req, { principal, params }) => {
  const body = await parseBody(req, updateCharacterSchema);
  return json(await updateCharacter(principal.user.id, params.id, body));
});

/** DELETE /api/v1/characters/:id — `{ok}`. */
export const DELETE = route<P>(async (_req, { principal, params }) => {
  await deleteCharacter(principal.user.id, params.id);
  return json({ ok: true });
});
