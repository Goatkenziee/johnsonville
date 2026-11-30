import { json, pageParams, route } from "@/server/http";
import { listJobs, listJobsQuery } from "@/server/admin";

/** GET /api/v1/admin/jobs?status=&type=&userId=&cursor=&limit= — Paginated<JobDTO> (admins only). */
export const GET = route(
  async (req) => {
    const url = new URL(req.url);
    const q = listJobsQuery.parse({
      status: url.searchParams.get("status") || undefined,
      type: url.searchParams.get("type") || undefined,
      userId: url.searchParams.get("userId") || undefined,
    });
    const { limit, cursor } = pageParams(req);
    return json(await listJobs({ ...q, limit, cursor }), { headers: { "cache-control": "no-store" } });
  },
  { admin: true },
);
