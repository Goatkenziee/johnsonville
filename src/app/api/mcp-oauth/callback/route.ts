import { publicRoute } from "@/server/http";
import { env } from "@/server/env";
import { completeAuthorization } from "@/server/mcp";

/**
 * GET /api/mcp-oauth/callback?code&state — OAuth redirect target for MCP connections.
 * Requires the same signed-in user who started the flow (a signed-out browser is sent to
 * log in and comes back here). Always ends with a 302 to Settings → Connections.
 */
export const GET = publicRoute(async (req, { principal }) => {
  const url = new URL(req.url);
  if (!principal) {
    const back = `/api/mcp-oauth/callback${url.search}`;
    return Response.redirect(new URL(`/login?next=${encodeURIComponent(back)}`, env.APP_URL), 302);
  }
  const outcome = await completeAuthorization(principal.user.id, {
    code: url.searchParams.get("code"),
    state: url.searchParams.get("state"),
    error: url.searchParams.get("error"),
    errorDescription: url.searchParams.get("error_description"),
  });
  const target = new URL("/app/settings", env.APP_URL);
  target.searchParams.set("tab", "connections");
  if (outcome.connectionId) target.searchParams.set("connection", outcome.connectionId);
  target.searchParams.set("status", outcome.ok ? "connected" : "error");
  if (!outcome.ok) target.searchParams.set("message", outcome.message.slice(0, 200));
  return Response.redirect(target, 302);
});
