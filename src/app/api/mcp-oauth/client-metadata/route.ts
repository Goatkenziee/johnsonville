import { publicRoute } from "@/server/http";
import { oauthClientMetadata } from "@/server/mcp";

/**
 * GET /api/mcp-oauth/client-metadata — OAuth Client ID Metadata Document (CIMD, SEP-991).
 * Authorization servers that support URL client ids (e.g. Higgsfield's Clerk) fetch this;
 * its URL is our client_id when APP_URL is HTTPS.
 */
export const GET = publicRoute(async () =>
  Response.json(oauthClientMetadata(), { headers: { "cache-control": "public, max-age=300" } }),
);
