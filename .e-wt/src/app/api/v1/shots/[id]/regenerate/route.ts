import { z } from "zod";
import { badRequest, json, route } from "@/server/http";
import { regenerateShot } from "@/server/director";

const bodySchema = z
  .object({
    videoPrompt: z.string().min(1).max(4000).optional(),
    keyframePrompt: z.string().min(1).max(4000).optional(),
    modelId: z.string().min(1).optional(),
  })
  .strict();

/** POST /api/v1/shots/:id/regenerate {videoPrompt?, keyframePrompt?, modelId?} — reshoot; re-cuts a published episode. */
export const POST = route<{ id: string }>(async (req, { params, principal }) => {
  // The body is optional ("regenerate as is").
  const text = await req.text();
  let raw: unknown = {};
  if (text.trim()) {
    try {
      raw = JSON.parse(text);
    } catch {
      throw badRequest("Request body must be valid JSON");
    }
  }
  await regenerateShot(params.id, principal.user.id, bodySchema.parse(raw));
  return json({ ok: true });
});
