import { json, route } from "@/server/http";
import { MCP_PRESETS } from "@/server/mcp";

/** GET /api/v1/mcp/presets — one-click MCP servers (e.g. Higgsfield account). */
export const GET = route(async () => json({ presets: MCP_PRESETS }));
