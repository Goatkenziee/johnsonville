import { renderSettingsSchema } from "@/lib/timeline/schema";
import { enqueueRender, toRenderDTO } from "@/server/editor";
import { badRequest, json, route } from "@/server/http";

/**
 * POST /api/v1/timelines/:id/render  body: Partial<RenderSettings> (may be empty) → 201 RenderDTO.
 * Progress arrives as `render.updated` events; poll GET /api/v1/renders/:id otherwise.
 */
export const POST = route<{ id: string }>(async (req, { params, principal }) => {
  const text = await req.text();
  let raw: unknown = {};
  if (text.trim()) {
    try {
      raw = JSON.parse(text);
    } catch {
      throw badRequest("Request body must be valid JSON");
    }
  }
  // Every field has a default, so the full schema accepts any subset of settings.
  const settings = renderSettingsSchema.parse(raw ?? {});
  const row = await enqueueRender(principal.user.id, params.id, settings);
  return json(await toRenderDTO(row), { status: 201 });
});
