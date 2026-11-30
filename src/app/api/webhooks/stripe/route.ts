import { boot } from "@/server/boot";
import { constructStripeEvent, processStripeEvent } from "@/server/billing";
import { errorResponse, json } from "@/server/http";

/**
 * POST /api/webhooks/stripe — Stripe event receiver. Reads the raw body (required for
 * signature verification), verifies with STRIPE_WEBHOOK_SECRET and processes each event
 * id exactly once. Handled: checkout.session.completed / async_payment_succeeded,
 * invoice.paid, customer.subscription.deleted (others are acknowledged and ignored).
 */
export async function POST(req: Request): Promise<Response> {
  try {
    await boot();
    const raw = Buffer.from(await req.arrayBuffer());
    const event = constructStripeEvent(raw, req.headers.get("stripe-signature"));
    const result = await processStripeEvent(event);
    return json({ received: true, ...result });
  } catch (err) {
    return errorResponse(err);
  }
}
