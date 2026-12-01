import { json, route } from "@/server/http";
import { testCredential } from "@/server/credentials";

/** POST /api/v1/credentials/:provider/test — cheap authenticated call with the saved key. */
export const POST = route<{ provider: string }>(async (_req, { params, principal }) => json(await testCredential(principal.user.id, params.provider)));
