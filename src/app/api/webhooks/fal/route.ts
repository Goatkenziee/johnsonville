import { boot } from "@/server/boot";
import { handleProviderWebhook } from "@/server/generation/webhooks";

/**
 * POST /api/webhooks/fal?job=<jobId>&sig=<hmac> — fal.ai completion callback. The signed
 * query identifies our job; we wake it so it polls the provider right away.
 */
export async function POST(req: Request): Promise<Response> {
  try {
    await boot();
    return await handleProviderWebhook("fal", req);
  } catch (err) {
    console.error("[webhooks/fal] failed", err);
    return new Response(JSON.stringify({ error: { code: "internal_error", message: "Webhook processing failed" } }), {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
}
