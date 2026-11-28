import { boot } from "@/server/boot";
import { handleProviderWebhook } from "@/server/generation/webhooks";

/**
 * POST /api/webhooks/higgsfield?job=<jobId>&sig=<hmac> — Higgsfield completion callback. The signed
 * query identifies our job; we wake it so it polls the provider right away.
 */
export async function POST(req: Request): Promise<Response> {
  try {
    await boot();
    return await handleProviderWebhook("higgsfield", req);
  } catch (err) {
    console.error("[webhooks/higgsfield] failed", err);
    return new Response(JSON.stringify({ error: { code: "internal_error", message: "Webhook processing failed" } }), {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
}
