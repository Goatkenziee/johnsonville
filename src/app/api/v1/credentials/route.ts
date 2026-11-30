import { json, route } from "@/server/http";
import { listCredentials } from "@/server/credentials";

/** GET /api/v1/credentials — every provider with the caller's key status (never secrets). */
export const GET = route(async (_req, { principal }) => json(await listCredentials(principal.user.id)));
