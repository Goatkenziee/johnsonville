import "server-only";
/**
 * Provider completion webhooks. The URL we hand to providers carries our own HMAC over the
 * job id (see context.ts), so a valid signature proves the URL came from us; the payload is
 * only a hint — the woken `generation.run` job polls the provider for the canonical result.
 */
import { getJob, wakeJob } from "@/server/jobs/queue";
import type { ProviderId } from "@/lib/types/generation";
import { verifyWebhookSignature } from "./context";
import { GENERATION_JOB } from "./run";

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

export async function handleProviderWebhook(provider: ProviderId, req: Request): Promise<Response> {
  const url = new URL(req.url);
  const jobId = url.searchParams.get("job");
  if (!verifyWebhookSignature(jobId, url.searchParams.get("sig"))) {
    return reply(401, { error: { code: "invalid_signature", message: "Invalid webhook signature" } });
  }
  // Drain the body so keep-alive connections are reusable; its content is not needed.
  await req.arrayBuffer().catch(() => undefined);
  const job = await getJob(jobId!);
  // 2xx for jobs we no longer track, otherwise providers keep retrying for hours.
  if (!job || job.type !== GENERATION_JOB) return reply(200, { ok: true, ignored: true });
  if (job.status === "queued" || job.status === "waiting") await wakeJob(job.id);
  return reply(200, { ok: true, provider });
}
