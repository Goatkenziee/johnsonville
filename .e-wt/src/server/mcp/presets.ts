/**
 * One-click MCP server presets for Settings → Connections / the Integrations hub.
 * Isomorphic data (no server imports) so UI code may import it too.
 */
export interface McpPreset {
  key: string;
  name: string;
  url: string;
  authType: "none" | "bearer" | "oauth";
  description: string;
  website: string;
  /** Hostnames that identify a connection as this preset (tool mapping, routing). */
  hosts: string[];
}

export const HIGGSFIELD_MCP_URL = "https://mcp.higgsfield.ai/mcp";

export const MCP_PRESETS: McpPreset[] = [
  {
    key: "higgsfield",
    name: "Higgsfield account",
    url: HIGGSFIELD_MCP_URL,
    authType: "oauth",
    description:
      "Generate with the models in your own Higgsfield plan (Seedance, Kling, Veo, Nano Banana, Soul, Cinema Studio...). Uses your Higgsfield credits; sign in with your Higgsfield account. Requires an active paid Higgsfield subscription.",
    website: "https://higgsfield.ai",
    hosts: ["mcp.higgsfield.ai"],
  },
];

export function getMcpPreset(key: string): McpPreset | undefined {
  return MCP_PRESETS.find((p) => p.key === key);
}

/** Which preset (if any) a server URL belongs to. */
export function presetForUrl(url: string): McpPreset | undefined {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  return MCP_PRESETS.find((p) => p.hosts.includes(host));
}
