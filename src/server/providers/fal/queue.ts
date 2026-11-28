import "server-only";
/**
 * fal queue REST client (research 05 §2–§4, §7). No SDK: submit → status → result → cancel
 * using the URLs returned by submit verbatim (status/result/cancel live under the *app base*
 * path, not the endpoint path — rebuilding them from the endpoint id 405s), plus the
 * storage upload flow. Credentials are only ever sent to fal hosts.
 */
import { ProviderError } from "../types";

export const FAL_QUEUE = "https://queue.fal.run";
export const FAL_REST = "https://rest.fal.ai";
export const FAL_API = "https://api.fal.ai/v1";

export interface FalSubmitResponse {
  request_id: string;
  status_url: string;
  response_url: string;
  cancel_url: string;
  queue_position?: number;
  status?: string;
}

export interface FalLog {
  message: string;
  level?: string;
  timestamp?: string;
}

export type FalStatus =
  | { status: "IN_QUEUE"; queue_position?: number; request_id?: string }
  | { status: "IN_PROGRESS"; logs?: FalLog[] | null; request_id?: string }
  | { status: "COMPLETED"; logs?: FalLog[] | null; metrics?: { inference_time?: number | null }; error?: string | null; error_type?: string | null; request_id?: string };

/** Base path for /requests/{id}/… routes. Fallback only — prefer the URLs from submit. */
export function falAppBase(endpointId: string): string {
  const p = endpointId.split("/");
  return ["workflows", "comfy"].includes(p[0] ?? "") ? p.slice(0, 3).join("/") : p.slice(0, 2).join("/");
}

/** Refuse to attach our key to non-fal hosts (mirrors the SDK's isValidUrl guard). */
export function assertFalUrl(u: string): URL {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    throw new ProviderError(`fal returned an invalid URL: ${u.slice(0, 120)}`, false);
  }
  const host = url.hostname;
  const ok =
    url.protocol === "https:" &&
    url.port === "" &&
    [/^fal\.ai$/, /\.fal\.ai$/, /^fal\.run$/, /\.fal\.run$/, /^queue\.falrun\.com$/].some((r) => r.test(host));
  if (!ok) throw new ProviderError(`Refusing to send fal credentials to ${host}`, false);
  return url;
}

/** Errors that are worth retrying: rate limits, gateway / runner failures. */
const RETRYABLE_ERROR_TYPES = new Set([
  "request_timeout",
  "runner_scheduling_failure",
  "runner_disconnected",
  "runner_server_error",
  "runner_connection_timeout",
  "startup_timeout",
  "internal_server_error",
]);

export function isRetryableFalErrorType(t: string | null | undefined): boolean {
  return !!t && RETRYABLE_ERROR_TYPES.has(t);
}

/** Convert a non-2xx fal response into a ProviderError (retryable for 429 / 5xx). */
export async function falError(res: Response, context: string): Promise<ProviderError> {
  const ct = res.headers.get("content-type") ?? "";
  let body: unknown;
  try {
    body = ct.includes("json") ? await res.json() : await res.text();
  } catch {
    body = undefined;
  }
  const obj = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : undefined;
  const detail = obj ? (obj.detail ?? obj.error ?? obj.message) : body;
  let msg: string;
  if (Array.isArray(detail)) {
    msg = detail
      .map((d) => {
        const e = (d ?? {}) as { loc?: unknown[]; msg?: string; type?: string };
        return `${(e.loc ?? []).filter((l) => l !== "body").join(".")}: ${e.msg ?? e.type ?? "invalid"}`;
      })
      .join("; ");
  } else if (typeof detail === "string" && detail) msg = detail;
  else if (detail && typeof detail === "object") msg = JSON.stringify(detail).slice(0, 300);
  else msg = `HTTP ${res.status}`;
  const errorType =
    (obj && typeof obj.error_type === "string" ? obj.error_type : undefined) ??
    res.headers.get("x-fal-error-type") ??
    (Array.isArray(detail) ? ((detail[0] as { type?: string } | undefined)?.type ?? undefined) : undefined);
  const userTimeout = res.status === 504 && res.headers.get("x-fal-request-timeout-type") === "user";
  const retryable = !userTimeout && (res.status === 429 || res.status >= 500 || isRetryableFalErrorType(errorType));
  return new ProviderError(`fal ${context} failed (${res.status}${errorType ? ` ${errorType}` : ""}): ${msg}`.slice(0, 1000), retryable, res.status);
}

function authHeaders(key: string): Record<string, string> {
  return { Authorization: `Key ${key}`, Accept: "application/json" };
}

async function send(url: string | URL, init: RequestInit, context: string): Promise<Response> {
  try {
    return await fetch(url, { ...init, redirect: "error" });
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw new ProviderError(`fal ${context}: network error (${err instanceof Error ? err.message : String(err)})`, true);
  }
}

export interface SubmitOptions {
  webhookUrl?: string;
  priority?: "normal" | "low";
  /** Output media TTL on fal's CDN (we copy outputs into our storage right away). */
  outputTtlSec?: number;
  signal?: AbortSignal;
}

export async function falSubmit(key: string, endpointId: string, input: Record<string, unknown>, o: SubmitOptions = {}): Promise<FalSubmitResponse> {
  const url = new URL(`${FAL_QUEUE}/${endpointId}`);
  if (o.webhookUrl) url.searchParams.set("fal_webhook", o.webhookUrl);
  const headers: Record<string, string> = {
    ...authHeaders(key),
    "Content-Type": "application/json",
    "x-fal-queue-priority": o.priority ?? "normal",
  };
  if (o.outputTtlSec) headers["x-fal-object-lifecycle-preference"] = JSON.stringify({ expiration_duration_seconds: o.outputTtlSec });
  const res = await send(url, { method: "POST", headers, body: JSON.stringify(input), signal: o.signal }, `submit to ${endpointId}`);
  if (!res.ok) throw await falError(res, `submit to ${endpointId}`);
  const body = (await res.json()) as Partial<FalSubmitResponse>;
  if (!body.request_id) throw new ProviderError("fal submit response had no request_id", true, res.status);
  const base = `${FAL_QUEUE}/${falAppBase(endpointId)}/requests/${body.request_id}`;
  // Persist the returned URLs verbatim; derive only when an old gateway omits one.
  return {
    request_id: body.request_id,
    status_url: body.status_url ?? `${base}/status`,
    response_url: body.response_url ?? base,
    cancel_url: body.cancel_url ?? `${base}/cancel`,
    queue_position: body.queue_position,
    status: body.status,
  };
}

export async function falStatus(key: string, statusUrl: string, signal?: AbortSignal): Promise<FalStatus> {
  const url = assertFalUrl(statusUrl);
  url.searchParams.set("logs", "1");
  const res = await send(url, { headers: authHeaders(key), signal }, "status");
  if (!res.ok) throw await falError(res, "status");
  return (await res.json()) as FalStatus;
}

export async function falResult(key: string, responseUrl: string, signal?: AbortSignal): Promise<unknown> {
  const url = assertFalUrl(responseUrl);
  const res = await send(url, { headers: authHeaders(key), signal }, "result");
  if (!res.ok) throw await falError(res, "result");
  return res.json();
}

/** PUT cancel_url → "CANCELLATION_REQUESTED" | "ALREADY_COMPLETED" | "NOT_FOUND" | HTTP status. */
export async function falCancel(key: string, cancelUrl: string, signal?: AbortSignal): Promise<string> {
  const url = assertFalUrl(cancelUrl);
  const res = await send(url, { method: "PUT", headers: authHeaders(key), signal }, "cancel");
  const body = (await res.json().catch(() => ({}))) as { status?: string };
  return body.status ?? String(res.status);
}

/** Upload bytes to fal storage (initiate + PUT); returns the public CDN URL. */
export async function falUpload(key: string, bytes: Buffer, contentType: string, fileName: string, o: { ttlSec?: number; signal?: AbortSignal } = {}): Promise<string> {
  const init = await send(
    `${FAL_REST}/storage/upload/initiate?storage_type=fal-cdn-v3`,
    {
      method: "POST",
      headers: {
        ...authHeaders(key),
        "Content-Type": "application/json",
        "X-Fal-Object-Lifecycle": JSON.stringify({ expiration_duration_seconds: o.ttlSec ?? 7 * 86_400 }),
      },
      body: JSON.stringify({ content_type: contentType, file_name: fileName }),
      signal: o.signal,
    },
    "upload initiate",
  );
  if (!init.ok) throw await falError(init, "upload initiate");
  const slot = (await init.json()) as { upload_url?: string; file_url?: string };
  if (!slot.upload_url || !slot.file_url) throw new ProviderError("fal upload initiate returned no upload_url", true);
  if (!slot.upload_url.startsWith("https://")) throw new ProviderError("fal upload_url is not https", false);
  // The signed upload URL carries its own auth: never send our key with it.
  const put = await send(slot.upload_url, { method: "PUT", headers: { "Content-Type": contentType }, body: new Uint8Array(bytes), signal: o.signal }, "upload");
  if (!put.ok) throw await falError(put, "upload");
  return slot.file_url;
}

/** Cheap authenticated call (pricing lookup needs a valid key). */
export async function falCheckKey(key: string): Promise<{ ok: boolean; message?: string }> {
  const res = await send(`${FAL_API}/models/pricing?endpoint_id=fal-ai/nano-banana-pro`, { headers: authHeaders(key), signal: AbortSignal.timeout(15_000) }, "key check");
  if (res.ok) return { ok: true, message: "fal key is valid" };
  if (res.status === 401 || res.status === 403) return { ok: false, message: "fal rejected the key (unauthorized)" };
  const err = await falError(res, "key check");
  return { ok: false, message: err.message };
}
