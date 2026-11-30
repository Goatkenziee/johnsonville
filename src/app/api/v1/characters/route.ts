import { json, parseBody, route } from "@/server/http";
import { createCharacter, createCharacterSchema, listCharacters } from "@/server/characters";

/** GET /api/v1/characters — CharacterDTO[]. */
export const GET = route(async (_req, { principal }) => {
  return json(await listCharacters(principal.user.id), { headers: { "cache-control": "no-store" } });
});

/** POST /api/v1/characters `{name, description, referenceAssetIds, voice?}` — 201 CharacterDTO. */
export const POST = route(async (req, { principal }) => {
  const body = await parseBody(req, createCharacterSchema);
  return json(await createCharacter(principal.user.id, body), { status: 201 });
});
