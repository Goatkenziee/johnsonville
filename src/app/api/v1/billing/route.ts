import { json, route } from "@/server/http";
import { getBillingDTO } from "@/server/billing";

/** GET /api/v1/billing — wallet, plans, credit packs and whether Stripe is configured. */
export const GET = route(async (_req, { principal }) => {
  return json(await getBillingDTO(principal.user.id), { headers: { "cache-control": "no-store" } });
});
