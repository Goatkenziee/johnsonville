import { json, route } from "@/server/http";
import { getAdminStats } from "@/server/admin";

/** GET /api/v1/admin/stats — AdminStatsDTO (admins only). */
export const GET = route(async () => json(await getAdminStats(), { headers: { "cache-control": "no-store" } }), { admin: true });
