import { badRequest, json, route } from "@/server/http";
import { generateCharacterSheet, sheetRequestSchema } from "@/server/characters";

type P = { id: string };

/**
 * POST /api/v1/characters/:id/sheet `{modelId?}` — 201 GenerationDTO. Starts a turnaround
 * sheet generation from the reference images; the result becomes the character's sheet.
 */
export const POST = route<P>(async (req, { principal, params }) => {
  const text = await req.text();
  let raw: unknown = {};
  if (text.trim()) {
    try {
      raw = JSON.parse(text);
    } catch {
      throw badRequest("Request body must be valid JSON");
    }
  }
  const body = sheetRequestSchema.parse(raw ?? {});
  return json(await generateCharacterSheet(principal.user.id, params.id, body), { status: 201 });
});
