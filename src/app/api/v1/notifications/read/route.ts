import { z } from "zod";
import { badRequest, json, route } from "@/server/http";
import { markNotificationsRead } from "@/server/notifications";

const bodySchema = z.object({ ids: z.array(z.string().min(1)).max(500).optional() });

/** POST /api/v1/notifications/read `{ids?}` — mark some (or all) notifications read. */
export const POST = route(async (req, { principal }) => {
  // An empty body means "mark everything read".
  const text = await req.text();
  let raw: unknown = {};
  if (text.trim()) {
    try {
      raw = JSON.parse(text);
    } catch {
      throw badRequest("Request body must be valid JSON");
    }
  }
  const { ids } = bodySchema.parse(raw ?? {});
  const updated = await markNotificationsRead(principal.user.id, ids);
  return json({ ok: true, updated });
});
