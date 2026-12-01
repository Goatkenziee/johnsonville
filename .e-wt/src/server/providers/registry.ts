import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/server/db";
import { providerCredentials } from "@/server/db/schema";
import { env } from "@/server/env";
import { decryptJson } from "@/server/security/crypto";
import type { BillingMode, ProviderId, TaskKind } from "@/lib/types/generation";
import type { ModelDef, ModelRoute } from "@/lib/models/types";
import type { ProviderAdapter } from "./types";

const g = globalThis as unknown as { __everreelProviders?: Map<ProviderId, ProviderAdapter> };

function registry(): Map<ProviderId, ProviderAdapter> {
  if (!g.__everreelProviders) g.__everreelProviders = new Map();
  return g.__everreelProviders;
}

/** Called by each provider module at import time. */
export function registerProvider(adapter: ProviderAdapter): void {
  registry().set(adapter.info.id, adapter);
}

export function getProvider(id: ProviderId): ProviderAdapter | undefined {
  return registry().get(id);
}

export function listProviders(): ProviderAdapter[] {
  return [...registry().values()];
}

export interface ResolvedCredentials {
  credentials: Record<string, string>;
  /** byok = the user's own key (no platform credits charged); platform = our key. */
  billing: Extract<BillingMode, "byok" | "platform">;
}

/**
 * Credential resolution order: the user's own key (BYOK) > a platform key saved by an
 * admin in the UI > platform env vars.
 */
export async function resolveCredentials(
  userId: string | null,
  providerId: ProviderId,
): Promise<ResolvedCredentials | null> {
  const adapter = getProvider(providerId);
  if (!adapter) return null;
  if (providerId === "mock") return { credentials: {}, billing: "platform" };
  if (userId) {
    const [own] = await db
      .select()
      .from(providerCredentials)
      .where(and(eq(providerCredentials.userId, userId), eq(providerCredentials.provider, providerId)))
      .limit(1);
    if (own) {
      try {
        return { credentials: decryptJson<Record<string, string>>(own.secret), billing: "byok" };
      } catch (err) {
        console.error(`[providers] could not decrypt ${providerId} credential for ${userId}`, err);
      }
    }
  }
  const [platform] = await db
    .select()
    .from(providerCredentials)
    .where(and(isNull(providerCredentials.userId), eq(providerCredentials.provider, providerId)))
    .limit(1);
  if (platform) {
    try {
      return { credentials: decryptJson<Record<string, string>>(platform.secret), billing: "platform" };
    } catch (err) {
      console.error(`[providers] could not decrypt platform ${providerId} credential`, err);
    }
  }
  const fromEnv = adapter.envCredentials();
  return fromEnv ? { credentials: fromEnv, billing: "platform" } : null;
}

export interface ResolvedRoute {
  adapter: ProviderAdapter;
  route: ModelRoute;
  credentials: Record<string, string>;
  billing: BillingMode;
}

export function mockRoute(model: ModelDef): ModelRoute {
  return { provider: "mock", endpoint: model.id };
}

/**
 * Pick the first route of `model` that supports `kind` and whose provider is configured.
 * Falls back to the offline mock provider according to MOCK_MODE.
 */
export async function selectRoute(
  userId: string | null,
  model: ModelDef,
  kind: TaskKind,
  opts: { preferProvider?: ProviderId; excludeProviders?: ProviderId[] } = {},
): Promise<ResolvedRoute | null> {
  const mock = getProvider("mock");
  if (env.MOCK_MODE === "always" && mock) {
    return { adapter: mock, route: mockRoute(model), credentials: {}, billing: "mock" };
  }
  const candidates = model.routes
    .filter((r) => !r.kinds || r.kinds.includes(kind))
    .filter((r) => !opts.excludeProviders?.includes(r.provider))
    .sort((a, b) =>
      opts.preferProvider ? Number(b.provider === opts.preferProvider) - Number(a.provider === opts.preferProvider) : 0,
    );
  for (const route of candidates) {
    const adapter = getProvider(route.provider);
    if (!adapter) continue;
    const creds = await resolveCredentials(userId, route.provider);
    if (creds) return { adapter, route, credentials: creds.credentials, billing: creds.billing };
  }
  if (env.MOCK_MODE === "auto" && mock) {
    return { adapter: mock, route: mockRoute(model), credentials: {}, billing: "mock" };
  }
  return null;
}

/** Which providers are usable for a user right now (Settings, model picker badges). */
export async function providerStatus(userId: string | null): Promise<
  Array<{ id: ProviderId; label: string; configured: boolean; source: "byok" | "platform" | null }>
> {
  const out = [];
  for (const a of listProviders()) {
    if (a.info.id === "mock") continue;
    const creds = await resolveCredentials(userId, a.info.id);
    out.push({ id: a.info.id, label: a.info.label, configured: !!creds, source: creds?.billing ?? null });
  }
  return out;
}
