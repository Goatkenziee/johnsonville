import { route } from "@/server/http";
import { env } from "@/server/env";
import { beginAuthorization } from "@/server/mcp";

/**
 * GET /api/v1/mcp/connections/:id/authorize — 302 to the server's OAuth page (PKCE +
 * state + resource). When stored tokens could simply be refreshed, 302 straight back to
 * Settings → Connections.
 */
export const GET = route<{ id: string }>(async (_req, { params, principal }) => {
  const target = await beginAuthorization(principal.user.id, params.id);
  const back = new URL(`/app/settings?tab=connections&connection=${encodeURIComponent(params.id)}&status=connected`, env.APP_URL);
  return Response.redirect(target ?? back, 302);
});
