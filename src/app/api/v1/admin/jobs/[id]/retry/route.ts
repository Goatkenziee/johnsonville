import { json, route } from "@/server/http";
import { retryJob } from "@/server/admin";

/** POST /api/v1/admin/jobs/:id/retry — re-queue a failed/canceled job (admins only). */
export const POST = route<{ id: string }>(
  async (_req, { params }) => {
    const job = await retryJob(params.id);
    return json({ ok: true, job });
  },
  { admin: true },
);
