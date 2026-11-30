import { json, parseBody, route } from "@/server/http";
import { adjustUserCredits, grantCreditsSchema } from "@/server/admin";

/** POST /api/v1/admin/users/:id/credits `{amount, note?}` — grant (or remove) credits → `{balance}` (admins only). */
export const POST = route<{ id: string }>(
  async (req, { params, principal }) => {
    const body = await parseBody(req, grantCreditsSchema);
    return json(await adjustUserCredits(principal.user.id, params.id, body));
  },
  { admin: true },
);
