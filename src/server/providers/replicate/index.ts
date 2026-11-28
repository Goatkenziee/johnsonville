import "server-only";
/**
 * Provider adapter: Replicate predictions API via the `replicate` npm package.
 * create (by model "owner/name" or version "owner/name:version") → poll get → cancel,
 * completion webhook (`webhook_events_filter: ["completed"]`), output URLs (strings or
 * FileOutput objects) turned into ProviderOutputs by the route's task kind.
 */
import fsp from "node:fs/promises";
import Replicate, { type Prediction } from "replicate";
import { env } from "@/server/env";
import { TASK_MODALITY } from "@/lib/types/generation";
import { registerProvider } from "../registry";
import { ProviderError, type PollResult, type ProviderAdapter, type ProviderContext, type ProviderOutput, type ProviderRequest, type ResolvedInput, type SubmitResult } from "../types";
import { buildMappedRequest } from "../fal/request";
import { REPLICATE_MAPPERS } from "./mappers";

export { REPLICATE_MAPPERS } from "./mappers";

const DATA_URI_MAX_BYTES = 8 * 1024 * 1024;

export function replicateToken(credentials: Record<string, string>): string {
  const token = credentials.apiToken?.trim() || credentials.key?.trim();
  if (!token) throw new ProviderError("Replicate credentials are missing the API token", false, 401);
  return token;
}

function client(credentials: Record<string, string>): Replicate {
  return new Replicate({ auth: replicateToken(credentials), userAgent: "studio-worker/1.0" });
}

/** "owner/name:version" → { version }, "owner/name" → { model }. */
export function replicateTarget(endpoint: string): { model: string } | { version: string } {
  const idx = endpoint.indexOf(":");
  return idx > 0 ? { version: endpoint.slice(idx + 1) } : { model: endpoint };
}

/** Replicate SDK errors carry the HTTP response: map status → retryability. */
export function toProviderError(err: unknown, context: string): ProviderError {
  if (err instanceof ProviderError) return err;
  const e = err as { response?: { status?: number }; message?: string };
  const status = e?.response?.status;
  const message = err instanceof Error ? err.message : String(err);
  return new ProviderError(`Replicate ${context} failed${status ? ` (${status})` : ""}: ${message}`.slice(0, 800), status === undefined || status === 429 || status >= 500, status);
}

async function inputUrl(input: ResolvedInput, ctx: ProviderContext, rep: Replicate): Promise<string> {
  if (ctx.appUrlIsPublic && input.appUrl) return input.appUrl;
  const size = await fsp
    .stat(input.localPath)
    .then((s) => s.size)
    .catch(() => Infinity);
  if (size < DATA_URI_MAX_BYTES) return ctx.dataUri(input);
  try {
    const file = await rep.files.create(await ctx.readInput(input), { assetId: input.assetId }, { signal: ctx.signal });
    return file.urls.get;
  } catch (err) {
    throw toProviderError(err, "file upload");
  }
}

function urlOf(v: unknown): string | undefined {
  if (typeof v === "string") return /^(https?:|data:)/.test(v) ? v : undefined;
  if (v && typeof v === "object") {
    const o = v as { url?: unknown };
    if (typeof o.url === "function") {
      const u = (o.url as () => URL | string)();
      return typeof u === "string" ? u : u.toString();
    }
    if (typeof o.url === "string") return o.url;
  }
  return undefined;
}

const EXT_KIND: Array<[RegExp, ProviderOutput["kind"]]> = [
  [/\.(mp4|mov|webm|mkv)(\?|$)/i, "video"],
  [/\.(png|jpe?g|webp|gif|avif)(\?|$)/i, "image"],
  [/\.(mp3|wav|m4a|aac|ogg|flac)(\?|$)/i, "audio"],
];

/** Prediction output → outputs (string / list / { key: url } shapes). Exported for tests. */
export function replicateOutputs(output: unknown, req: ProviderRequest): ProviderOutput[] {
  const modality = TASK_MODALITY[req.kind];
  const fallbackKind: ProviderOutput["kind"] = modality === "text" ? "text" : modality;
  const values = Array.isArray(output) ? output : output && typeof output === "object" && !urlOf(output) ? Object.values(output) : [output];
  const outputs: ProviderOutput[] = [];
  for (const v of values) {
    const url = urlOf(v);
    if (url) {
      const kind = EXT_KIND.find(([re]) => re.test(url))?.[1] ?? fallbackKind;
      outputs.push({ kind, url });
    } else if (typeof v === "string" && v && modality === "text") outputs.push({ kind: "text", text: v, mime: "text/plain" });
  }
  return outputs;
}

/** Interpret a prediction. Exported for tests. */
export function interpretPrediction(p: Pick<Prediction, "status" | "output" | "error" | "logs" | "metrics">, req: ProviderRequest): PollResult {
  switch (p.status) {
    case "succeeded": {
      const outputs = replicateOutputs(p.output, req);
      if (!outputs.length) return { type: "failed", error: "Replicate succeeded without returning any output", retryable: false };
      return { type: "completed", outputs, usage: p.metrics?.predict_time ? { units: p.metrics.predict_time } : undefined };
    }
    case "failed":
      return { type: "failed", error: `Replicate: ${typeof p.error === "string" ? p.error : JSON.stringify(p.error ?? "prediction failed")}`.slice(0, 800), retryable: false };
    case "canceled":
    case "aborted":
      return { type: "failed", error: `Replicate prediction ${p.status}`, retryable: false };
    default: {
      const pct = /(\d{1,3})%\|/.exec(p.logs?.split("\n").reverse().find((l) => /\d+%\|/.test(l)) ?? "");
      return {
        type: "pending",
        progress: pct ? Math.min(1, Number(pct[1]) / 100) : p.status === "starting" ? 0 : undefined,
        message: p.status === "starting" ? "Starting model" : "Generating",
        pollAfterMs: req.model.modality === "video" ? 5_000 : 2_000,
      };
    }
  }
}

const replicateAdapter: ProviderAdapter = {
  info: {
    id: "replicate",
    label: "Replicate",
    description: "Run open and proprietary models hosted on Replicate.",
    website: "https://replicate.com",
    docsUrl: "https://replicate.com/docs",
    credentialFields: [{ key: "apiToken", label: "API token", secret: true, placeholder: "r8_...", help: "replicate.com/account/api-tokens" }],
    envVars: ["REPLICATE_API_TOKEN"],
  },

  envCredentials() {
    return env.REPLICATE_API_TOKEN ? { apiToken: env.REPLICATE_API_TOKEN } : null;
  },

  async submit(req, ctx): Promise<SubmitResult> {
    const rep = client(ctx.credentials);
    const { endpoint, body } = await buildMappedRequest(req, REPLICATE_MAPPERS, (input) => inputUrl(input, ctx, rep), "Replicate");
    let prediction: Prediction;
    try {
      prediction = await rep.predictions.create({
        ...replicateTarget(endpoint),
        input: body,
        ...(ctx.appUrlIsPublic && ctx.webhookUrl.startsWith("https://") ? { webhook: ctx.webhookUrl, webhook_events_filter: ["completed" as const] } : {}),
        signal: ctx.signal,
      });
    } catch (err) {
      throw toProviderError(err, `create on ${endpoint}`);
    }
    const now = interpretPrediction(prediction, req);
    if (now.type === "completed") return { type: "completed", outputs: now.outputs, usage: now.usage };
    if (now.type === "failed") throw new ProviderError(now.error, now.retryable ?? false);
    return { type: "pending", externalId: prediction.id, state: { endpoint }, pollAfterMs: now.pollAfterMs };
  },

  async poll(req, externalId, _state, ctx): Promise<PollResult> {
    try {
      return interpretPrediction(await client(ctx.credentials).predictions.get(externalId, { signal: ctx.signal }), req);
    } catch (err) {
      const pe = toProviderError(err, "status");
      if (pe.status === 404) return { type: "failed", error: pe.message, retryable: false };
      throw pe;
    }
  },

  async cancel(_req, externalId, ctx): Promise<void> {
    try {
      await client(ctx.credentials).predictions.cancel(externalId, { signal: ctx.signal });
    } catch (err) {
      throw toProviderError(err, "cancel");
    }
  },

  async testCredentials(credentials) {
    try {
      const account = await client(credentials).accounts.current({ signal: AbortSignal.timeout(15_000) });
      return { ok: true, message: `Connected as ${account.username}` };
    } catch (err) {
      return { ok: false, message: toProviderError(err, "key check").message };
    }
  },
};

registerProvider(replicateAdapter);

export default replicateAdapter;
