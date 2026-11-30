import { createStudioMcpHandler } from "@/server/mcp-server";

/**
 * Our MCP server (Streamable HTTP): `POST /api/mcp/mcp` with `Authorization: Bearer evr_…`.
 * Stateless, so GET/DELETE session operations answer 405 per the transport spec.
 * Tools: see src/server/mcp-server/tools.ts (ARCHITECTURE §7).
 */
const handler = createStudioMcpHandler();

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export { handler as GET, handler as POST, handler as DELETE };
