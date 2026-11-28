import "server-only";
/**
 * Provider adapter: fal.ai (primary aggregator). Queue API with webhooks, input hosting
 * (public app URL → data URI → fal storage upload), per-family request mappers keyed by
 * `route.mapper`, COMPLETED-with-error handling and output extraction.
 */
import fsp from "node:fs/promises";
import path from "node:path";
import { env } from "@/server/env";
import { registerProvider } from "../registry";
import { ProviderError, type PollResult, type ProviderAdapter, type ProviderContext, type ProviderRequest, type ResolvedInput, type SubmitResult } from "../types";
import { FAL_MAPPERS } from "./mappers";
import { extractOutputs } from "./outputs";
import { buildMappedRequest } from "./request";
import { falAppBase, falCancel, falCheckKey, falResult, falStatus, falSubmit, falUpload, FAL_QUEUE, isRetryableFalErrorType, type FalLog, type FalStatus } from "./queue";

export { FAL_MAPPERS } from "./mappers";
export { extractOutputs, parseWordTimings } from "./outputs";
export * from "./queue";

/** Inline inputs below this size as data URIs (images / audio); larger files are uploaded. */
export const DATA_URI_MAX_BYTES = 8 * 1024 * 1024;
/** fal CDN retention we request for outputs (we copy them into our storage on completion). */
const OUTPUT_TTL_SEC = 2 * 86_400;

interface FalState extends Record<string, unknown> {
  requestId: string;
  endpoint: string;
  statusUrl: string;
  responseUrl: string;
  cancelUrl: string;
}

/** cancel() receives only the request id, so remember the cancel URLs fal handed back. */
const cancelUrls = new Map<string, string>();
function rememberCancelUrl(requestId: string, url: string): void {
  cancelUrls.set(requestId, url);
  if (cancelUrls.size > 2000) cancelUrls.delete(cancelUrls.keys().next().value!);
}

export function falKey(credentials: Record<string, string>): string {
  const key = credentials.key?.trim() || (credentials.keyId && credentials.keySecret ? `${credentials.keyId}:${credentials.keySecret}` : "");
  if (!key) throw new ProviderError("fal credentials are missing the API key", false, 401);
  return key;
}

/** Make one input reachable by fal's model servers. */
export async function falInputUrl(input: ResolvedInput, ctx: ProviderContext, key: string): Promise<string> {
  if (ctx.appUrlIsPublic && input.appUrl) return input.appUrl;
  const size = await fsp
    .stat(input.localPath)
    .then((s) => s.size)
    .catch(() => Infinity);
  // Video always goes through storage: data URIs bloat the queue payload and some video
  // fields only accept fetchable URLs.
  if (input.kind !== "video" && size < DATA_URI_MAX_BYTES) return ctx.dataUri(input);
  const bytes = await ctx.readInput(input);
  const ext = path.extname(input.localPath) || "";
  return falUpload(key, bytes, input.mime || "application/octet-stream", `${input.assetId}${ext}`, { signal: ctx.signal });
}

/** Build the endpoint + body for a request (inputs made reachable by `toUrl`). Exported for tests. */
export function buildFalRequest(req: ProviderRequest, toUrl: (input: ResolvedInput) => Promise<string>): Promise<{ endpoint: string; body: Record<string, unknown> }> {
  return buildMappedRequest(req, FAL_MAPPERS, toUrl, "fal");
}

/** Progress hint from model logs ("45%", "step 12/30"). */
export function progressFromLogs(logs: FalLog[] | null | undefined): number | undefined {
  if (!logs?.length) return undefined;
  for (let i = logs.length - 1; i >= 0; i--) {
    const m = logs[i]?.message ?? "";
    const pct = /(\d{1,3}(?:\.\d+)?)\s?%/.exec(m);
    if (pct) return Math.min(1, Number(pct[1]) / 100);
    const frac = /(\d+)\s?\/\s?(\d+)/.exec(m);
    if (frac && Number(frac[2]) > 0) return Math.min(1, Number(frac[1]) / Number(frac[2]));
  }
  return undefined;
}

function pollDelay(req: ProviderRequest): number {
  return req.model.modality === "video" ? 5_000 : 1_500;
}

function stateOf(raw: Record<string, unknown>, externalId: string, req: ProviderRequest): FalState {
  const endpoint = typeof raw.endpoint === "string" ? raw.endpoint : req.route.endpoint;
  const base = `${FAL_QUEUE}/${falAppBase(endpoint)}/requests/${externalId}`;
  return {
    requestId: externalId,
    endpoint,
    statusUrl: typeof raw.statusUrl === "string" ? raw.statusUrl : `${base}/status`,
    responseUrl: typeof raw.responseUrl === "string" ? raw.responseUrl : base,
    cancelUrl: typeof raw.cancelUrl === "string" ? raw.cancelUrl : `${base}/cancel`,
  };
}

/** Interpret a status body. Exported for tests. */
export async function handleFalStatus(key: string, status: FalStatus, state: FalState, req: ProviderRequest, signal?: AbortSignal): Promise<PollResult> {
  if (status.status === "IN_QUEUE") {
    const pos = typeof status.queue_position === "number" ? status.queue_position : undefined;
    return { type: "pending", progress: 0, message: pos !== undefined ? `Queued at fal (position ${pos + 1})` : "Queued at fal", pollAfterMs: pollDelay(req) };
  }
  if (status.status === "IN_PROGRESS") {
    return { type: "pending", progress: progressFromLogs(status.logs), message: "Generating", pollAfterMs: pollDelay(req) };
  }
  if (status.status !== "COMPLETED") {
    // Unknown stage: keep polling.
    return { type: "pending", message: "Generating", pollAfterMs: pollDelay(req) };
  }
  // COMPLETED does not mean success: failed / cancelled requests end here too.
  if (status.error || status.error_type) {
    return {
      type: "failed",
      error: `fal: ${status.error ?? status.error_type}${status.error_type && status.error ? ` (${status.error_type})` : ""}`,
      retryable: isRetryableFalErrorType(status.error_type),
    };
  }
  let result: unknown;
  try {
    result = await falResult(key, state.responseUrl, signal);
  } catch (err) {
    if (err instanceof ProviderError && err.status && err.status >= 400 && err.status < 500 && err.status !== 429) {
      return { type: "failed", error: err.message, retryable: false };
    }
    throw err;
  }
  const outputs = extractOutputs(result, req.kind);
  if (!outputs.length) return { type: "failed", error: "fal completed without returning any media", retryable: false };
  return { type: "completed", outputs };
}

const falAdapter: ProviderAdapter = {
  info: {
    id: "fal",
    label: "fal.ai",
    description: "Hundreds of image, video and audio models (Kling, Veo, Seedance, Wan, FLUX, Nano Banana...) behind one key.",
    website: "https://fal.ai",
    docsUrl: "https://docs.fal.ai",
    credentialFields: [{ key: "key", label: "API key", secret: true, placeholder: "fal key (id:secret)", help: "Create one at fal.ai/dashboard/keys." }],
    envVars: ["FAL_KEY"],
  },

  envCredentials() {
    return env.FAL_KEY ? { key: env.FAL_KEY } : null;
  },

  async submit(req, ctx): Promise<SubmitResult> {
    const key = falKey(ctx.credentials);
    const { endpoint, body } = await buildFalRequest(req, (input) => falInputUrl(input, ctx, key));
    ctx.log(`fal submit ${endpoint}`, { fields: Object.keys(body) });
    const submitted = await falSubmit(key, endpoint, body, {
      // fal can only call us back when our URL is reachable from the internet.
      webhookUrl: ctx.appUrlIsPublic ? ctx.webhookUrl : undefined,
      outputTtlSec: OUTPUT_TTL_SEC,
      signal: ctx.signal,
    });
    rememberCancelUrl(submitted.request_id, submitted.cancel_url);
    const state: FalState = {
      requestId: submitted.request_id,
      endpoint,
      statusUrl: submitted.status_url,
      responseUrl: submitted.response_url,
      cancelUrl: submitted.cancel_url,
    };
    return { type: "pending", externalId: submitted.request_id, state, pollAfterMs: pollDelay(req) };
  },

  async poll(req, externalId, rawState, ctx): Promise<PollResult> {
    const key = falKey(ctx.credentials);
    const state = stateOf(rawState, externalId, req);
    rememberCancelUrl(externalId, state.cancelUrl);
    const status = await falStatus(key, state.statusUrl, ctx.signal);
    const result = await handleFalStatus(key, status, state, req, ctx.signal);
    if (result.type === "completed" || result.type === "failed") cancelUrls.delete(externalId);
    return result;
  },

  async cancel(req, externalId, ctx): Promise<void> {
    const key = falKey(ctx.credentials);
    const url = cancelUrls.get(externalId) ?? `${FAL_QUEUE}/${falAppBase(req.route.endpoint)}/requests/${externalId}/cancel`;
    const outcome = await falCancel(key, url, ctx.signal);
    ctx.log(`fal cancel ${externalId}: ${outcome}`);
    cancelUrls.delete(externalId);
  },

  async testCredentials(credentials) {
    try {
      return await falCheckKey(falKey(credentials));
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  },
};

registerProvider(falAdapter);

export default falAdapter;
