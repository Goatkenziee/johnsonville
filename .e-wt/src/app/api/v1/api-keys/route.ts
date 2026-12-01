import { z } from "zod";
import { HttpError, json, parseBody, route } from "@/server/http";
import { createApiKey, listApiKeys } from "@/server/apikeys";
import type { ApiKeyDTO } from "@/lib/api/types";

const MAX_ACTIVE_KEYS = 25;

type KeyRow = Awaited<ReturnType<typeof listApiKeys>>[number];

function toApiKeyDTO(k: KeyRow): ApiKeyDTO {
  return {
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    scopes: k.scopes,
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    createdAt: k.createdAt.toISOString(),
    revokedAt: k.revokedAt?.toISOString() ?? null,
  };
}

/** GET /api/v1/api-keys — ApiKeyDTO[] (newest first, revoked keys included for audit). */
export const GET = route(async (_req, { principal }) => {
  const rows = await listApiKeys(principal.user.id);
  rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return json(rows.map(toApiKeyDTO), { headers: { "cache-control": "no-store" } });
});

const createSchema = z.object({ name: z.string().trim().min(1).max(100) });

/** POST /api/v1/api-keys `{name}` — 201 `{key, ...ApiKeyDTO}`; the plaintext key is shown only once. */
export const POST = route(async (req, { principal }) => {
  if (principal.via === "api_key") {
    throw new HttpError(403, "API keys can only be created from a signed-in browser session", "forbidden");
  }
  const { name } = await parseBody(req, createSchema);
  const existing = await listApiKeys(principal.user.id);
  if (existing.filter((k) => !k.revokedAt).length >= MAX_ACTIVE_KEYS) {
    throw new HttpError(400, `You can have at most ${MAX_ACTIVE_KEYS} active API keys — revoke one first`, "too_many_keys");
  }
  const created = await createApiKey(principal.user.id, name);
  const dto: ApiKeyDTO & { key: string } = {
    id: created.id,
    name: created.name,
    prefix: created.prefix,
    scopes: ["*"],
    lastUsedAt: null,
    createdAt: created.createdAt.toISOString(),
    revokedAt: null,
    key: created.key,
  };
  return json(dto, { status: 201, headers: { "cache-control": "no-store" } });
});
