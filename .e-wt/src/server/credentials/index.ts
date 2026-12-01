import "server-only";
/**
 * Bring-your-own-key provider credentials (per user). Secrets are stored AES-GCM encrypted
 * (`encryptJson`) in provider_credentials.secret and are never returned by any function in
 * this module: DTOs only carry a non-secret hint (last 4 chars of the main secret).
 * Platform-wide keys (userId null) are managed by admins in src/server/admin.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db";
import { providerCredentials, type ProviderCredentialRow } from "@/server/db/schema";
import { badRequest, notFound } from "@/server/http";
import { getProvider, listProviders } from "@/server/providers/registry";
import type { ProviderAdapter } from "@/server/providers/types";
import { decryptJson, encryptJson } from "@/server/security/crypto";
import { newId } from "@/lib/ids";
import type { CredentialDTO } from "@/lib/api/types";
import { PROVIDER_IDS, type ProviderId } from "@/lib/types/generation";

export const saveCredentialSchema = z.object({
  fields: z.record(z.string().min(1).max(100), z.string().max(10_000)),
});
export type SaveCredentialInput = z.infer<typeof saveCredentialSchema>;

const TEST_TIMEOUT_MS = 20_000;

/** Validate a provider id from a URL segment (mock and unknown providers are 404). */
export function credentialProvider(provider: string): { id: ProviderId; adapter: ProviderAdapter } {
  // "mcp" is configured through MCP connections (src/server/mcp), not key fields.
  if (provider === "mock" || provider === "mcp" || !(PROVIDER_IDS as readonly string[]).includes(provider)) throw notFound("Provider");
  const id = provider as ProviderId;
  const adapter = getProvider(id);
  if (!adapter) throw notFound("Provider");
  return { id, adapter };
}

/** Non-secret hint: "…" + last 4 chars of the first secret field that has a value. */
export function credentialHint(adapter: ProviderAdapter, fields: Record<string, string>): string | null {
  const main = adapter.info.credentialFields.find((f) => f.secret && fields[f.key]) ?? adapter.info.credentialFields.find((f) => fields[f.key]);
  const value = main ? fields[main.key] : undefined;
  if (!value) return null;
  return value.length <= 4 ? "…" : `…${value.slice(-4)}`;
}

async function ownRow(userId: string, provider: ProviderId): Promise<ProviderCredentialRow | undefined> {
  const [row] = await db
    .select()
    .from(providerCredentials)
    .where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, provider)))
    .limit(1);
  return row;
}

async function platformProviders(): Promise<Set<ProviderId>> {
  const rows = await db.select({ provider: providerCredentials.provider }).from(providerCredentials).where(isNull(providerCredentials.userId));
  return new Set(rows.map((r) => r.provider));
}

function toDTO(adapter: ProviderAdapter, row: ProviderCredentialRow | undefined, platformAvailable: boolean): CredentialDTO {
  const info = adapter.info;
  return {
    provider: info.id,
    label: info.label,
    description: info.description,
    website: info.website,
    ...(info.docsUrl ? { docsUrl: info.docsUrl } : {}),
    fields: info.credentialFields.map((f) => ({ key: f.key, label: f.label, secret: f.secret, placeholder: f.placeholder, optional: f.optional, help: f.help })),
    configured: !!row,
    hint: row?.hint ?? null,
    status: row?.status ?? "unknown",
    statusMessage: row?.statusMessage ?? null,
    platformAvailable,
  };
}

/** Every registered provider except mock, with the user's key status (never the secret). */
export async function listCredentials(userId: string): Promise<CredentialDTO[]> {
  const [own, platform] = await Promise.all([
    db.select().from(providerCredentials).where(eq(providerCredentials.userId, userId)),
    platformProviders(),
  ]);
  const byProvider = new Map(own.map((r) => [r.provider, r]));
  return listProviders()
    .filter((a) => a.info.id !== "mock" && a.info.id !== "mcp")
    .map((a) => toDTO(a, byProvider.get(a.info.id), platform.has(a.info.id) || !!a.envCredentials()))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export async function getCredential(userId: string, provider: string): Promise<CredentialDTO> {
  const { id, adapter } = credentialProvider(provider);
  const platform = await platformProviders();
  return toDTO(adapter, await ownRow(userId, id), platform.has(id) || !!adapter.envCredentials());
}

/**
 * Save (create or update) the user's key. Unknown field keys are rejected; a blank secret
 * field keeps the previously saved value so non-secret fields (base URL, region) can be
 * edited without re-typing the key. Status resets to "unknown" until tested.
 */
export async function saveCredential(userId: string, provider: string, input: SaveCredentialInput): Promise<CredentialDTO> {
  const { id, adapter } = credentialProvider(provider);
  const allowed = new Map(adapter.info.credentialFields.map((f) => [f.key, f]));
  const existing = await ownRow(userId, id);
  let previous: Record<string, string> = {};
  if (existing) {
    try {
      previous = decryptJson<Record<string, string>>(existing.secret);
    } catch {
      previous = {}; // undecryptable (rotated APP_SECRET): treat as a fresh save
    }
  }
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.fields)) {
    if (!allowed.has(k)) throw badRequest(`Unknown field "${k}" for ${adapter.info.label}`);
    const value = v.trim();
    if (value) fields[k] = value;
  }
  for (const f of adapter.info.credentialFields) {
    // Keep an existing secret when the client left it blank or omitted it.
    const kept = previous[f.key];
    if (f.secret && !fields[f.key] && kept) fields[f.key] = kept;
  }
  for (const f of adapter.info.credentialFields) {
    if (!f.optional && !fields[f.key]) throw badRequest(`${f.label} is required`);
  }
  const secret = encryptJson(fields);
  const hint = credentialHint(adapter, fields);
  if (existing) {
    await db
      .update(providerCredentials)
      .set({ secret, hint, status: "unknown", statusMessage: null, lastCheckedAt: null, updatedAt: sql`now()` })
      .where(eq(providerCredentials.id, existing.id));
  } else {
    await db
      .insert(providerCredentials)
      .values({ id: newId("crd"), userId, provider: id, secret, hint })
      .onConflictDoUpdate({
        target: [providerCredentials.userId, providerCredentials.provider],
        set: { secret, hint, status: "unknown", statusMessage: null, lastCheckedAt: null, updatedAt: sql`now()` },
      });
  }
  return getCredential(userId, id);
}

export async function deleteCredential(userId: string, provider: string): Promise<void> {
  const { id } = credentialProvider(provider);
  await db.delete(providerCredentials).where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, id)));
}

/**
 * Validate the user's saved key with the adapter's cheap authenticated call and persist
 * the outcome on the row. Without a saved key, the platform key (admin row or env) is
 * tested instead (status is then not persisted).
 */
export async function testCredential(userId: string, provider: string): Promise<{ ok: boolean; message: string }> {
  const { id, adapter } = credentialProvider(provider);
  const row = await ownRow(userId, id);
  let fields: Record<string, string> | null = null;
  if (row) {
    try {
      fields = decryptJson<Record<string, string>>(row.secret);
    } catch {
      fields = null;
    }
    if (!fields) {
      const message = "The saved key can't be decrypted (the server secret changed). Save it again.";
      await recordStatus(row.id, false, message);
      return { ok: false, message };
    }
  } else {
    const [platform] = await db
      .select()
      .from(providerCredentials)
      .where(and(isNull(providerCredentials.userId), eq(providerCredentials.provider, id)))
      .limit(1);
    if (platform) {
      try {
        fields = decryptJson<Record<string, string>>(platform.secret);
      } catch {
        fields = null;
      }
    }
    fields ??= adapter.envCredentials();
    if (!fields) return { ok: false, message: `No ${adapter.info.label} key saved yet.` };
  }
  if (!adapter.testCredentials) {
    const message = "Saved. This provider has no test endpoint; the key is checked on the first generation.";
    if (row) await recordStatus(row.id, true, message);
    return { ok: true, message };
  }
  let result: { ok: boolean; message?: string };
  try {
    result = await Promise.race([
      adapter.testCredentials(fields),
      new Promise<{ ok: boolean; message: string }>((resolve) =>
        setTimeout(() => resolve({ ok: false, message: `${adapter.info.label} did not answer within ${TEST_TIMEOUT_MS / 1000} s` }), TEST_TIMEOUT_MS).unref?.(),
      ),
    ]);
  } catch (err) {
    result = { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  const message = (result.message ?? (result.ok ? "Key works." : "Key was rejected.")).slice(0, 500);
  if (row) await recordStatus(row.id, result.ok, message);
  return { ok: result.ok, message };
}

async function recordStatus(rowId: string, ok: boolean, message: string): Promise<void> {
  await db
    .update(providerCredentials)
    .set({ status: ok ? "ok" : "error", statusMessage: message, lastCheckedAt: new Date(), updatedAt: sql`now()` })
    .where(eq(providerCredentials.id, rowId));
}
