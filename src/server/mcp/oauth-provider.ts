import "server-only";
/**
 * DB-backed OAuthClientProvider for @modelcontextprotocol/sdk (OAuth 2.1 + PKCE S256,
 * RFC 9728 discovery, RFC 8707 `resource`, DCR or CIMD client ids).
 *
 * Server-side flow: we never redirect from inside the SDK; redirectToAuthorization()
 * captures the URL and the authorize route answers 302 with it. The `state` param is a
 * random token stored on the connection and matched in the OAuth callback (that is how the
 * callback finds the connection). Per research 04 §6.2, Higgsfield's AS metadata issuer
 * does not match Clerk's callback `iss`; the SDK binds credentials to the PRM's
 * authorization_servers[0] and does not enforce `iss`, and neither do we.
 */
import type { OAuthClientProvider, OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { env, appName } from "@/server/env";
import { randomToken } from "@/server/security/crypto";
import { getConnectionRow, patchConnection, readOAuth, readSecret, type McpOAuthState, type McpSecret } from "./store";

export const OAUTH_CALLBACK_PATH = "/api/mcp-oauth/callback";
export const CLIENT_METADATA_PATH = "/api/mcp-oauth/client-metadata";
/** Authorization requests older than this are rejected in the callback. */
export const OAUTH_STATE_TTL_MS = 15 * 60_000;

function appOrigin(): string {
  return env.APP_URL.replace(/\/+$/, "");
}

export function oauthRedirectUrl(): string {
  return `${appOrigin()}${OAUTH_CALLBACK_PATH}`;
}

/**
 * CIMD (SEP-991) client id URL — only usable when APP_URL is HTTPS (the authorization
 * server fetches the document). Otherwise the SDK falls back to dynamic registration.
 */
export function clientMetadataUrl(): string | undefined {
  return appOrigin().startsWith("https://") ? `${appOrigin()}${CLIENT_METADATA_PATH}` : undefined;
}

export const DEFAULT_OAUTH_SCOPE = "openid email offline_access";

/** The public client document served at CLIENT_METADATA_PATH (and sent for DCR). */
export function oauthClientMetadata(): OAuthClientMetadata & { client_id?: string } {
  const cimd = clientMetadataUrl();
  return {
    ...(cimd ? { client_id: cimd } : {}),
    client_name: appName,
    client_uri: appOrigin(),
    redirect_uris: [oauthRedirectUrl()],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: DEFAULT_OAUTH_SCOPE,
  };
}

/** Decode the (unverified) email claim of an ID token for display only. */
function emailFromIdToken(idToken: string | undefined): string | undefined {
  if (!idToken) return undefined;
  const payload = idToken.split(".")[1];
  if (!payload) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { email?: unknown };
    return typeof claims.email === "string" ? claims.email.slice(0, 200) : undefined;
  } catch {
    return undefined;
  }
}

export class DbOAuthProvider implements OAuthClientProvider {
  /** Set by redirectToAuthorization() — the URL the browser must be sent to. */
  pendingAuthorizationUrl?: URL;
  readonly clientMetadataUrl?: string;

  private constructor(
    readonly connectionId: string,
    private secret: McpSecret,
    private oauth: McpOAuthState,
  ) {
    this.clientMetadataUrl = clientMetadataUrl();
  }

  static async load(connectionId: string): Promise<DbOAuthProvider> {
    const row = await getConnectionRow(connectionId);
    if (!row) throw new Error(`MCP connection ${connectionId} not found`);
    return new DbOAuthProvider(connectionId, readSecret(row), readOAuth(row));
  }

  get redirectUrl(): string {
    return oauthRedirectUrl();
  }

  get clientMetadata(): OAuthClientMetadata {
    // `client_id` belongs to the CIMD document only, never to a DCR request body.
    const { client_id: _omit, ...meta } = oauthClientMetadata();
    void _omit;
    return meta;
  }

  /** Token expiry known from the last saveTokens() (ms epoch). */
  get expiresAt(): number | undefined {
    return this.oauth.expiresAt;
  }

  get hasRefreshToken(): boolean {
    return !!this.secret.tokens?.refresh_token;
  }

  async state(): Promise<string> {
    const state = randomToken(24);
    this.oauth = { ...this.oauth, state, stateIssuedAt: Date.now() };
    await patchConnection(this.connectionId, { oauth: { state, stateIssuedAt: this.oauth.stateIssuedAt } });
    return state;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.secret.clientInformation;
  }

  async saveClientInformation(info: OAuthClientInformationMixed): Promise<void> {
    this.secret = { ...this.secret, clientInformation: info };
    const source: McpOAuthState["clientIdSource"] = info.client_id === this.clientMetadataUrl ? "cimd" : "dcr";
    await patchConnection(this.connectionId, { secret: { clientInformation: info }, oauth: { clientIdSource: source } });
  }

  tokens(): OAuthTokens | undefined {
    return this.secret.tokens;
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    // Keep the SDK's object unchanged (it carries the `issuer` binding); a refresh response
    // may omit refresh_token, in which case the previous one stays valid.
    const merged: OAuthTokens = tokens.refresh_token || !this.secret.tokens?.refresh_token ? tokens : { ...tokens, refresh_token: this.secret.tokens.refresh_token };
    const now = Date.now();
    const expiresAt = typeof merged.expires_in === "number" && merged.expires_in > 0 ? now + merged.expires_in * 1000 : undefined;
    const accountEmail = emailFromIdToken(merged.id_token) ?? this.oauth.accountEmail;
    this.secret = { ...this.secret, tokens: merged };
    this.oauth = { ...this.oauth, expiresAt, tokensObtainedAt: now, scope: merged.scope ?? this.oauth.scope, accountEmail };
    await patchConnection(this.connectionId, {
      secret: { tokens: merged },
      oauth: { expiresAt, tokensObtainedAt: now, scope: this.oauth.scope, accountEmail },
    });
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    this.pendingAuthorizationUrl = authorizationUrl;
  }

  async saveCodeVerifier(codeVerifier: string): Promise<void> {
    this.secret = { ...this.secret, codeVerifier };
    await patchConnection(this.connectionId, { secret: { codeVerifier } });
  }

  codeVerifier(): string {
    const v = this.secret.codeVerifier;
    if (!v) throw new Error("No PKCE code verifier saved for this connection — start the authorization again");
    return v;
  }

  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): Promise<void> {
    const secret: Partial<McpSecret> = {};
    const oauth: Partial<McpOAuthState> = {};
    if (scope === "all" || scope === "client") secret.clientInformation = undefined;
    if (scope === "all" || scope === "tokens") {
      secret.tokens = undefined;
      oauth.expiresAt = undefined;
    }
    if (scope === "all" || scope === "verifier") secret.codeVerifier = undefined;
    if (scope === "all" || scope === "discovery") oauth.discovery = undefined;
    for (const k of Object.keys(secret) as Array<keyof McpSecret>) delete this.secret[k];
    for (const k of Object.keys(oauth) as Array<keyof McpOAuthState>) delete this.oauth[k];
    await patchConnection(this.connectionId, { secret, oauth });
  }

  async saveDiscoveryState(state: OAuthDiscoveryState): Promise<void> {
    this.oauth = { ...this.oauth, discovery: state };
    await patchConnection(this.connectionId, { oauth: { discovery: state } });
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.oauth.discovery;
  }

  /** Consume the pending state + verifier after a successful code exchange. */
  async clearPendingAuthorization(): Promise<void> {
    delete this.secret.codeVerifier;
    delete this.oauth.state;
    delete this.oauth.stateIssuedAt;
    await patchConnection(this.connectionId, { secret: { codeVerifier: undefined }, oauth: { state: undefined, stateIssuedAt: undefined } });
  }
}
