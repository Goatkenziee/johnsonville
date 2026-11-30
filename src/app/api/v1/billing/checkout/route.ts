import { z } from "zod";
import { json, parseBody, route } from "@/server/http";
import { createCheckout } from "@/server/billing";

const bodySchema = z.union([
  z.object({ packId: z.string().min(1).max(100) }).strict(),
  z.object({ planId: z.enum(["free", "creator", "pro", "studio"]) }).strict(),
]);

/** POST /api/v1/billing/checkout `{packId}` | `{planId}` → `{url}` (Stripe Checkout or billing portal). */
export const POST = route(async (req, { principal }) => {
  if (principal.via === "api_key") {
    // Purchases are a browser flow; keep API keys from spending real money.
    return json({ error: { code: "forbidden", message: "Checkout requires a signed-in browser session" } }, { status: 403 });
  }
  const body = await parseBody(req, bodySchema);
  return json(await createCheckout(principal.user.id, body));
});
