import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { apiKeys, user } from "@/server/db/schema";
import { randomToken, sha256Hex } from "@/server/security/crypto";
import { newId } from "@/lib/ids";

const PREFIX = "evr_";

export interface CreatedApiKey {
  id: string;
  name: string;
  /** Plaintext key — shown to the user exactly once. */
  key: string;
  prefix: string;
  createdAt: Date;
}

export async function createApiKey(userId: string, name: string, scopes: string[] = ["*"]): Promise<CreatedApiKey> {
  const key = `${PREFIX}${randomToken(24)}`;
  const id = newId("key");
  const prefix = key.slice(0, PREFIX.length + 6);
  const [row] = await db
    .insert(apiKeys)
    .values({ id, userId, name, prefix, hash: sha256Hex(key), scopes })
    .returning();
  return { id, name, key, prefix, createdAt: row!.createdAt };
}

export async function listApiKeys(userId: string) {
  return db
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      prefix: apiKeys.prefix,
      scopes: apiKeys.scopes,
      lastUsedAt: apiKeys.lastUsedAt,
      createdAt: apiKeys.createdAt,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.userId, userId));
}

export async function revokeApiKey(userId: string, id: string): Promise<void> {
  await db
    .update(apiKeys)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(apiKeys.id, id), eq(apiKeys.userId, userId)));
}

export async function verifyApiKey(token: string): Promise<{
  keyId: string;
  scopes: string[];
  user: { id: string; name: string; email: string; image: string | null; role: string };
} | null> {
  if (!token.startsWith(PREFIX)) return null;
  const rows = await db
    .select({
      keyId: apiKeys.id,
      scopes: apiKeys.scopes,
      expiresAt: apiKeys.expiresAt,
      userId: user.id,
      name: user.name,
      email: user.email,
      image: user.image,
      role: user.role,
      banned: user.banned,
    })
    .from(apiKeys)
    .innerJoin(user, eq(user.id, apiKeys.userId))
    .where(and(eq(apiKeys.hash, sha256Hex(token)), isNull(apiKeys.revokedAt)))
    .limit(1);
  const r = rows[0];
  if (!r || r.banned) return null;
  if (r.expiresAt && r.expiresAt.getTime() < Date.now()) return null;
  void db.update(apiKeys).set({ lastUsedAt: sql`now()` }).where(eq(apiKeys.id, r.keyId)).catch(() => {});
  return {
    keyId: r.keyId,
    scopes: r.scopes,
    user: { id: r.userId, name: r.name, email: r.email, image: r.image, role: r.role ?? "user" },
  };
}
