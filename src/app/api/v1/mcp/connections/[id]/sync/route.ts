import { json, route } from "@/server/http";
import { syncConnection } from "@/server/mcp";

/** POST /api/v1/mcp/connections/:id/sync — reconnect and refresh the tool list. */
export const POST = route<{ id: string }>(async (_req, { params, principal }) => json(await syncConnection(principal.user.id, params.id)));
