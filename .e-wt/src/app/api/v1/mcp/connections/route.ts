import { json, parseBody, route } from "@/server/http";
import { createConnection, createConnectionSchema, listConnections } from "@/server/mcp";

/** GET /api/v1/mcp/connections — the caller's MCP servers (never tokens). */
export const GET = route(async (_req, { principal }) => json(await listConnections(principal.user.id)));

/**
 * POST /api/v1/mcp/connections `{name,url,authType,bearerToken?}` or `{preset:"higgsfield"}`.
 * OAuth connections come back "pending"; send the browser to …/authorize next.
 */
export const POST = route(async (req, { principal }) => {
  const body = await parseBody(req, createConnectionSchema);
  return json(await createConnection(principal.user.id, body), { status: 201 });
});
