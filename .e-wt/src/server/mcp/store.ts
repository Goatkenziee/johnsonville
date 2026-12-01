import "server-only";
/**
 * Persistence for MCP connections. Secret material (bearer token, OAuth tokens, PKCE
 * verifier, client information incl. any DCR client_secret) lives encrypted in
 * mcp_connections.secret; non-secret bookkeeping (state param, discovery metadata, token
 * expiry) in the mcp_connections.oauth jsonb column.
 */
import { eq, sql } from "drizzle-orm";
import type { OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { db } from "@/server/db";
import { mcpConnections, type McpConnectionRow } from "@/server/db/schema";
import { decryptJson, encryptJson } from "@/server/security/crypto";

export interface McpSecret {
  bearerToken?: string;
  /** Tokens exactly as the SDK handed them to saveTokens() (incl. its `issuer` stamp). */
  tokens?: OAuthTokens & { issuer?: string };
  codeVerifier?: string;
  clientInformation?: OAuthClientInformationMixed & { issuer?: string };
}

export interface McpOAuthState {
  /** Pending authorization `state` param and when it was issued (ms). */
  state?: string;
  stateIssuedAt?: number;
  discovery?: OAuthDiscoveryState;
  /** Absolute access-token expiry (ms) computed from expires_in, when known. */
  expiresAt?: number;
  tokensObtainedAt?: number;
  scope?: string;
  /** "dcr" | "cimd" — how the client id was obtained (for diagnostics). */
  clientIdSource?: "dcr" | "cimd" | "preregistered";
  /** Display-only account label decoded from the ID token, when present. */
  accountEmail?: string;
  /** Preset key this connection was created from (e.g. "higgsfield"). */
  preset?: string;
}

export function readSecret(row: Pick<McpConnectionRow, "secret">): McpSecret {
  if (!row.secret) return {};
  try {
    return decryptJson<McpSecret>(row.secret);
  } catch {
    return {}; // undecryptable after a secret rotation: behaves like "not connected"
  }
}

export function readOAuth(row: Pick<McpConnectionRow, "oauth">): McpOAuthState {
  return (row.oauth ?? {}) as McpOAuthState;
}

export async function getConnectionRow(id: string): Promise<McpConnectionRow | undefined> {
  const [row] = await db.select().from(mcpConnections).where(eq(mcpConnections.id, id)).limit(1);
  return row;
}

/**
 * Read-modify-write the encrypted secret and/or oauth bookkeeping. Re-reads the row first
 * so concurrent writers (worker refreshing a token while a sync runs) don't clobber each
 * other's unrelated fields. `undefined` values in a patch delete that key.
 */
export async function patchConnection(
  id: string,
  patch: { secret?: Partial<McpSecret>; oauth?: Partial<McpOAuthState> },
): Promise<void> {
  const row = await getConnectionRow(id);
  if (!row) return;
  const set: Partial<typeof mcpConnections.$inferInsert> = {};
  if (patch.secret) {
    const merged: Record<string, unknown> = { ...readSecret(row) };
    for (const [k, v] of Object.entries(patch.secret)) {
      if (v === undefined) delete merged[k];
      else merged[k] = v;
    }
    set.secret = Object.keys(merged).length ? encryptJson(merged) : null;
  }
  if (patch.oauth) {
    const merged: Record<string, unknown> = { ...readOAuth(row) };
    for (const [k, v] of Object.entries(patch.oauth)) {
      if (v === undefined) delete merged[k];
      else merged[k] = v;
    }
    set.oauth = merged;
  }
  await db
    .update(mcpConnections)
    .set({ ...set, updatedAt: sql`now()` })
    .where(eq(mcpConnections.id, id));
}

export async function setConnectionStatus(id: string, status: McpConnectionRow["status"], message: string | null): Promise<void> {
  await db
    .update(mcpConnections)
    .set({ status, statusMessage: message ? message.slice(0, 500) : null, updatedAt: sql`now()` })
    .where(eq(mcpConnections.id, id));
}
