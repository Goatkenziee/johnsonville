import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { admin } from "better-auth/plugins/admin";
import { db } from "@/server/db";
import { account, session, user, verification } from "@/server/db/schema";
import { adminEmails, appName, env } from "@/server/env";
import { rootSecret } from "@/server/security/crypto";
import { ensureWallet } from "@/server/credits";
import { verifyApiKey } from "@/server/apikeys";

function createAuth() {
  const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    socialProviders.google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
  }
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    socialProviders.github = { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET };
  }
  return betterAuth({
    appName,
    baseURL: env.APP_URL,
    secret: rootSecret(),
    trustedOrigins: [env.APP_URL],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user, session, account, verification },
    }),
    emailAndPassword: { enabled: true, autoSignIn: true, minPasswordLength: 8 },
    socialProviders,
    session: { cookieCache: { enabled: true, maxAge: 5 * 60 } },
    plugins: [admin({ defaultRole: "user", adminRoles: ["admin"] }), nextCookies()],
    databaseHooks: {
      user: {
        create: {
          before: async (u) => ({
            data: { ...u, role: adminEmails().includes(String(u.email).toLowerCase()) ? "admin" : "user" },
          }),
          after: async (u) => {
            await ensureWallet(u.id);
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

const g = globalThis as unknown as { __everreelAuth?: Auth };

/** Lazily constructed Better Auth instance (avoids touching secrets/db at build time). */
export function getAuth(): Auth {
  if (!g.__everreelAuth) g.__everreelAuth = createAuth();
  return g.__everreelAuth;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
}

export function toSessionUser(u: { id: string; name: string; email: string; image?: string | null; role?: string | null }): SessionUser {
  return { id: u.id, name: u.name, email: u.email, image: u.image ?? null, role: u.role ?? "user" };
}

export interface RequestPrincipal {
  user: SessionUser;
  via: "session" | "api_key";
  scopes: string[];
}

/**
 * Authenticate an API request: `Authorization: Bearer <api key>` (developer keys, MCP)
 * or the browser session cookie.
 */
export async function authenticateRequest(req: Request): Promise<RequestPrincipal | null> {
  const authz = req.headers.get("authorization");
  if (authz?.toLowerCase().startsWith("bearer ")) {
    const token = authz.slice(7).trim();
    const key = await verifyApiKey(token);
    if (!key) return null;
    return { user: key.user, via: "api_key", scopes: key.scopes };
  }
  const s = await getAuth().api.getSession({ headers: req.headers });
  if (!s?.user) return null;
  return { user: toSessionUser(s.user as never), via: "session", scopes: ["*"] };
}
