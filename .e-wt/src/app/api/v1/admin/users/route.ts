import { json, pageParams, route } from "@/server/http";
import { listUsers, listUsersQuery } from "@/server/admin";

/** GET /api/v1/admin/users?q=&cursor=&limit= — Paginated<AdminUserDTO> (admins only). */
export const GET = route(
  async (req) => {
    const { q } = listUsersQuery.parse({ q: new URL(req.url).searchParams.get("q") || undefined });
    const { limit, cursor } = pageParams(req);
    return json(await listUsers({ q, limit, cursor }), { headers: { "cache-control": "no-store" } });
  },
  { admin: true },
);
