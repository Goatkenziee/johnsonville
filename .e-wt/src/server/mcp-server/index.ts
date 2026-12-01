import "server-only";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { BRAND } from "@/lib/brand";
import { verifyApiKey } from "@/server/apikeys";
import { boot } from "@/server/boot";
import { registerStudioTools } from "./tools";

export { TOOL_NAMES, defaultModelFor, registerStudioTools, type McpPrincipal } from "./tools";

const INSTRUCTIONS = [
  `${BRAND.name} studio: every major image, video and audio model behind one API, plus the AI Director that turns one prompt into an edited film, series or live channel.`,
  "Typical flow: list_models / list_presets → estimate → generate_image | generate_video | generate_audio (pass waitSeconds to get the media in one call) → get_generation.",
  "Films: create_production → get_production; steer_production gives notes; control_production pauses, resumes or stops.",
  "Generations spend the account's credits unless the user's own provider key or the offline mock serves them; estimate first for long videos.",
].join("\n");

/** Bearer `evr_…` API key → AuthInfo (user id in `extra`, read by tools). */
async function verifyBearer(_req: Request, token?: string) {
  if (!token) return undefined;
  await boot();
  const key = await verifyApiKey(token);
  if (!key) return undefined;
  return {
    token,
    clientId: key.keyId,
    scopes: key.scopes,
    extra: { userId: key.user.id, keyId: key.keyId, role: key.user.role },
  };
}

/**
 * Web-standard handler for our Streamable HTTP MCP server (2026-07-28 + 2025 stateless
 * fallback), authenticated with API keys. Mounted at `/api/mcp/[transport]`.
 */
export function createStudioMcpHandler(): (req: Request) => Promise<Response> {
  const handler = createMcpHandler(registerStudioTools, {
    serverInfo: { name: `${BRAND.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-studio`, version: "1.0.0" },
    instructions: INSTRUCTIONS,
    telemetry: false,
  });
  return withMcpAuth(handler, verifyBearer, { required: true });
}
