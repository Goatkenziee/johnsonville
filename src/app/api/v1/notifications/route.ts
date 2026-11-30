import { json, pageParams, route } from "@/server/http";
import { listNotifications } from "@/server/notifications";

/** GET /api/v1/notifications?cursor=&limit=&unread=1 — Paginated<NotificationDTO> (+ `unread` count). */
export const GET = route(async (req, { principal }) => {
  const { limit, cursor } = pageParams(req);
  const unread = new URL(req.url).searchParams.get("unread");
  const page = await listNotifications(principal.user.id, { limit, cursor, unreadOnly: unread === "1" || unread === "true" });
  return json(page, { headers: { "cache-control": "no-store" } });
});
