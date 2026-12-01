import "server-only";
/**
 * Provider adapter: Higgsfield REST API (api.higgsfield.ai). Idempotent submits keyed by our
 * generation id, `hf_webhook` callbacks, presigned uploads for inputs when our URLs are not
 * public (Higgsfield does not accept data URIs), output extraction from the status body.
 * Outputs and inputs expire on Higgsfield 7 days after completion — the worker copies
 * outputs into our storage as soon as the request completes.
 */
import { createHash } from "node:crypto";
import { env } from "@/server/env";
import { registerProvider } from "../registry";
import { ProviderError, type PollResult, type ProviderAdapter, type ProviderContext, type ProviderRequest, type ResolvedInput, type SubmitResult } from "../types";
import { extractOutputs } from "../fal/outputs";
import { buildMappedRequest } from "../fal/request";
import { HiggsfieldClient, higgsfieldCredential, normalizeHfStatus, type HfStatusBody } from "./client";
import { HIGGSFIELD_MAPPERS } from "./mappers";

export { HiggsfieldClient, higgsfieldCredential, normalizeHfStatus } from "./client";
export { HIGGSFIELD_MAPPERS } from "./mappers";
export { verifyHiggsfieldWebhook, verifyStandardWebhook, signStandardWebhook, parseHiggsfieldWebhook, type HiggsfieldWebhookPayload } from "./webhook";

/** Keep Higgsfield's copy for one day — we ingest outputs immediately. */
const EXPIRES_AFTER_SEC = 86_400;

/**
 * Idempotency key = generation id + body fingerprint: a retry of the same submit replays
 * (no double charge), while a resubmit whose inputs were re-uploaded (new URLs) gets a new
 * key instead of a 422 "Idempotency-Key was already used with different parameters".
 */
export function higgsfieldIdempotencyKey(generationId: string, endpoint: string, body: Record<string, unknown>): string {
  const canonical = JSON.stringify(Object.keys(body).sort().map((k) => [k, body[k]]));
  const digest = createHash("sha256").update(`${endpoint}\n${canonical}`).digest("hex").slice(0, 16);
  return `${generationId}-${digest}`;
}

function client(credentials: Record<string, string>): HiggsfieldClient {
  return new HiggsfieldClient(higgsfieldCredential(credentials));
}

export async function higgsfieldInputUrl(input: ResolvedInput, ctx: ProviderContext, hf: HiggsfieldClient): Promise<string> {
  if (ctx.appUrlIsPublic && input.appUrl) return input.appUrl;
  const bytes = await ctx.readInput(input);
  return hf.upload(bytes, input.mime || "application/octet-stream", ctx.signal);
}

export function buildHiggsfieldRequest(req: ProviderRequest, toUrl: (input: ResolvedInput) => Promise<string>): Promise<{ endpoint: string; body: Record<string, unknown> }> {
  return buildMappedRequest(req, HIGGSFIELD_MAPPERS, toUrl, "Higgsfield");
}

function errorText(e: unknown): string {
  if (!e) return "";
  if (typeof e === "string") return e;
  if (typeof e === "object") {
    const o = e as { message?: unknown; detail?: unknown };
    if (typeof o.message === "string") return o.message;
    if (typeof o.detail === "string") return o.detail;
    return JSON.stringify(e).slice(0, 300);
  }
  return String(e);
}

/** Interpret a status body (also the shape of a webhook `payload`). Exported for tests. */
export function interpretHiggsfieldStatus(body: HfStatusBody, req: ProviderRequest): PollResult {
  const status = normalizeHfStatus(body.status);
  const delay = req.model.modality === "video" ? 6_000 : 2_500;
  switch (status) {
    case "queued":
      return { type: "pending", progress: 0, message: "Queued at Higgsfield", pollAfterMs: delay };
    case "in_progress":
      return { type: "pending", message: "Generating", pollAfterMs: delay, progress: typeof body.progress === "number" ? Math.min(1, Math.max(0, body.progress > 1 ? body.progress / 100 : body.progress)) : undefined };
    case "failed":
      return { type: "failed", error: `Higgsfield: ${errorText(body.error) || "generation failed"} (not charged)`, retryable: false };
    case "nsfw":
      return { type: "failed", error: "Higgsfield moderation rejected the input or output (not charged)", retryable: false };
    case "canceled":
      return { type: "failed", error: "Canceled at Higgsfield", retryable: false };
    case "completed": {
      const payload = (body.payload && typeof body.payload === "object" ? body.payload : body) as Record<string, unknown>;
      const outputs = extractOutputs(payload, req.kind);
      // A completed answer without media is a paid request with a missing result: don't retry blindly.
      if (!outputs.length) return { type: "failed", error: "Higgsfield completed without a media URL", retryable: false };
      return { type: "completed", outputs };
    }
  }
}

const higgsfieldAdapter: ProviderAdapter = {
  info: {
    id: "higgsfield",
    label: "Higgsfield",
    description: "Higgsfield API: Cinema Studio, Soul, Genjutsu and hosted Seedance / Kling / Wan models, with idempotent billing.",
    website: "https://higgsfield.ai",
    docsUrl: "https://docs.higgsfield.ai",
    credentialFields: [
      { key: "keyId", label: "API key ID", secret: false, placeholder: "key id", help: "Create keys in the Higgsfield Console." },
      { key: "keySecret", label: "API key secret", secret: true, placeholder: "key secret" },
    ],
    envVars: ["HIGGSFIELD_API_KEY", "HIGGSFIELD_API_SECRET"],
  },

  envCredentials(): Record<string, string> | null {
    const id = env.HIGGSFIELD_API_KEY;
    const secret = env.HIGGSFIELD_API_SECRET;
    if (id && secret) return { keyId: id, keySecret: secret };
    // HIGGSFIELD_API_KEY may hold the combined "id:secret" credential.
    if (id && id.includes(":")) return { key: id };
    return null;
  },

  async submit(req, ctx): Promise<SubmitResult> {
    const hf = client(ctx.credentials);
    const { endpoint, body } = await buildHiggsfieldRequest(req, (input) => higgsfieldInputUrl(input, ctx, hf));
    ctx.log(`higgsfield submit ${endpoint}`, { fields: Object.keys(body) });
    const submitted = await hf.submit(endpoint, body, {
      idempotencyKey: higgsfieldIdempotencyKey(ctx.generationId, endpoint, body),
      webhookUrl: ctx.appUrlIsPublic && ctx.webhookUrl.startsWith("https://") ? ctx.webhookUrl : undefined,
      expiresAfterSec: EXPIRES_AFTER_SEC,
      signal: ctx.signal,
    });
    return {
      type: "pending",
      externalId: submitted.requestId,
      state: { endpoint, ...(submitted.correlationId ? { correlationId: submitted.correlationId } : {}) },
      pollAfterMs: req.model.modality === "video" ? 8_000 : 3_000,
    };
  },

  async poll(req, externalId, _state, ctx): Promise<PollResult> {
    const hf = client(ctx.credentials);
    let body: HfStatusBody;
    try {
      body = await hf.status(externalId, ctx.signal);
    } catch (err) {
      // 404: the request is gone (deleted / never existed) — permanent.
      if (err instanceof ProviderError && err.status === 404) return { type: "failed", error: err.message, retryable: false };
      throw err;
    }
    return interpretHiggsfieldStatus(body, req);
  },

  async cancel(_req, externalId, ctx): Promise<void> {
    const outcome = await client(ctx.credentials).cancel(externalId, ctx.signal);
    ctx.log(`higgsfield cancel ${externalId}: ${outcome}`);
  },

  async testCredentials(credentials) {
    try {
      return await client(credentials).check();
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  },
};

registerProvider(higgsfieldAdapter);

export default higgsfieldAdapter;
