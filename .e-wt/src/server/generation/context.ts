import "server-only";
/**
 * Everything a provider adapter gets besides the request: credentials, whether our signed
 * URLs are reachable from the internet, a signed webhook URL that wakes the polling job,
 * and resolved input files (local path + signed URL).
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { env } from "@/server/env";
import { getAssets } from "@/server/assets";
import { storage, extFromMime } from "@/server/storage";
import { sign, verifySignature } from "@/server/security/crypto";
import { ProviderError, type ProviderContext, type ResolvedInput } from "@/server/providers/types";
import type { GenerationRow } from "@/server/db/schema";
import type { ProviderId } from "@/lib/types/generation";

/**
 * True when APP_URL can be fetched by third parties: not localhost / loopback / private
 * (RFC 1918, CGNAT, link-local, ULA) / single-label or *.local / *.internal hosts.
 */
export function isPublicAppUrl(appUrl: string = env.APP_URL): boolean {
  let url: URL;
  try {
    url = new URL(appUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host === "0.0.0.0") return false;
  if (/\.(localhost|local|internal|lan|home|test|invalid|example)$/.test(host)) return false;
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const [a = 0, b = 0] = host.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    return true;
  }
  if (ipVersion === 6) {
    if (host === "::1" || host === "::") return false;
    if (/^f[cd]/.test(host) || host.startsWith("fe80")) return false;
    if (host.startsWith("::ffff:")) return isPublicAppUrl(`http://${host.slice(7)}`);
    return true;
  }
  // Single-label hosts (docker service names, intranet) are not publicly resolvable.
  return host.includes(".");
}

// ---------------------------------------------------------------------------
// Webhooks: /api/webhooks/<provider>?job=<jobId>&sig=<hmac("webhook:<jobId>")>
// ---------------------------------------------------------------------------

export function webhookSignature(jobId: string): string {
  return sign(`webhook:${jobId}`);
}

export function webhookUrlFor(provider: ProviderId, jobId: string): string {
  const base = env.APP_URL.replace(/\/$/, "");
  return `${base}/api/webhooks/${provider}?job=${encodeURIComponent(jobId)}&sig=${webhookSignature(jobId)}`;
}

export function verifyWebhookSignature(jobId: string | null | undefined, sig: string | null | undefined): boolean {
  if (!jobId || !sig || jobId.length > 200 || sig.length > 200) return false;
  return verifySignature(`webhook:${jobId}`, sig);
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/** Per-generation cache of downloaded inputs (remote storage only), reused across polls. */
function inputCacheDir(generationId: string): string {
  return path.resolve(env.DATA_DIR, "tmp", "gen-inputs", generationId.replace(/[^\w-]/g, ""));
}

export async function cleanupInputCache(generationId: string): Promise<void> {
  if (storage().name === "local") return;
  await fsp.rm(inputCacheDir(generationId), { recursive: true, force: true }).catch(() => undefined);
}

/**
 * Resolve the generation's input refs into ResolvedInput (absolute local path + signed
 * URL). Local storage hands out the real file; remote storage downloads once per
 * generation into a cache dir that `cleanupInputCache` removes when the generation ends.
 */
export async function resolveInputs(gen: Pick<GenerationRow, "id" | "inputs">): Promise<ResolvedInput[]> {
  if (!gen.inputs.length) return [];
  const rows = await getAssets([...new Set(gen.inputs.map((i) => i.assetId))]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const s = storage();
  const out: ResolvedInput[] = [];
  for (const ref of gen.inputs) {
    const asset = byId.get(ref.assetId);
    if (!asset) throw new ProviderError(`Input asset ${ref.assetId} was deleted`, false, 410);
    let localPath: string;
    if (s.name === "local") {
      localPath = (await s.toLocalFile(asset.storageKey)).path;
    } else {
      const dir = inputCacheDir(gen.id);
      localPath = path.join(dir, `${asset.id}.${extFromMime(asset.mime)}`);
      try {
        await fsp.access(localPath);
      } catch {
        await fsp.mkdir(dir, { recursive: true });
        const tmp = `${localPath}.${process.pid}.part`;
        await pipeline(await s.get(asset.storageKey), fs.createWriteStream(tmp));
        await fsp.rename(tmp, localPath);
      }
    }
    out.push({
      role: ref.role,
      assetId: asset.id,
      kind: asset.kind,
      mime: asset.mime,
      width: asset.width,
      height: asset.height,
      durationMs: asset.durationMs,
      localPath,
      appUrl: await s.signedUrl(asset.storageKey, 24 * 3600),
    });
  }
  return out;
}

export function buildProviderContext(args: {
  gen: Pick<GenerationRow, "id" | "userId">;
  provider: ProviderId;
  jobId: string;
  credentials: Record<string, string>;
  signal: AbortSignal;
  log: (message: string, data?: unknown) => void;
}): ProviderContext {
  const readInput = (input: ResolvedInput) => fsp.readFile(input.localPath);
  return {
    userId: args.gen.userId,
    generationId: args.gen.id,
    credentials: args.credentials,
    signal: args.signal,
    appUrlIsPublic: isPublicAppUrl(),
    webhookUrl: webhookUrlFor(args.provider, args.jobId),
    readInput,
    async dataUri(input) {
      const data = await readInput(input);
      return `data:${input.mime || "application/octet-stream"};base64,${data.toString("base64")}`;
    },
    log: (message, data) => args.log(`[${args.provider}] ${message}`, data),
  };
}
