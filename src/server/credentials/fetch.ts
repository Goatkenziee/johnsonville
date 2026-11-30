import "server-only";
/**
 * Small fetch helpers shared by the direct REST provider adapters (Kling, MiniMax, Luma,
 * ComfyUI, Google file download). Maps HTTP failures to ProviderError with retryability:
 * network errors, 408, 429 and 5xx are retryable; other 4xx are not.
 */
import { ProviderError, type ResolvedInput } from "@/server/providers/types";
import type { InputRole } from "@/lib/types/generation";

export const DEFAULT_TIMEOUT_MS = 60_000;

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

function combineSignals(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Extract a readable message from a provider JSON / text error body. */
export function errorMessageFrom(body: unknown, fallback: string): string {
  if (!body) return fallback;
  if (typeof body === "string") return body.slice(0, 500) || fallback;
  if (typeof body === "object") {
    const o = body as Record<string, unknown>;
    const nested = o.error && typeof o.error === "object" ? (o.error as Record<string, unknown>) : undefined;
    const base = o.base_resp && typeof o.base_resp === "object" ? (o.base_resp as Record<string, unknown>) : undefined;
    for (const v of [nested?.message, o.message, o.detail, o.error, o.failure_reason, base?.status_msg]) {
      if (typeof v === "string" && v) return v.slice(0, 500);
    }
    return JSON.stringify(body).slice(0, 500);
  }
  return fallback;
}

export interface FetchOptions extends Omit<RequestInit, "signal"> {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Provider label used in error messages. */
  label: string;
}

/** fetch → Response with errors mapped to ProviderError (non-2xx included). */
export async function providerFetch(url: string, opts: FetchOptions): Promise<Response> {
  const { label, timeoutMs = DEFAULT_TIMEOUT_MS, signal, ...init } = opts;
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: combineSignals(signal, timeoutMs) });
  } catch (err) {
    if (signal?.aborted) throw new ProviderError(`${label}: request aborted`, false);
    throw new ProviderError(`${label}: network error (${err instanceof Error ? err.message : String(err)})`, true);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      /* keep text */
    }
    throw new ProviderError(`${label}: HTTP ${res.status} ${errorMessageFrom(body, res.statusText)}`.slice(0, 800), isRetryableStatus(res.status), res.status);
  }
  return res;
}

export async function providerFetchJson<T = unknown>(url: string, opts: FetchOptions): Promise<T> {
  const res = await providerFetch(url, opts);
  const text = await res.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ProviderError(`${opts.label}: invalid JSON response`, true, res.status);
  }
}

export async function providerFetchBuffer(url: string, opts: FetchOptions): Promise<{ data: Buffer; mime: string | null }> {
  const res = await providerFetch(url, { timeoutMs: 300_000, ...opts });
  return { data: Buffer.from(await res.arrayBuffer()), mime: res.headers.get("content-type") };
}

/** Run a credential check and turn any error into { ok:false, message }. */
export async function testWith(fn: () => Promise<string>): Promise<{ ok: boolean; message?: string }> {
  try {
    return { ok: true, message: await fn() };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

export function requireField(credentials: Record<string, string>, key: string, label: string): string {
  const v = credentials[key]?.trim();
  if (!v) throw new ProviderError(`${label} credentials are missing "${key}"`, false, 401);
  return v;
}

// ---------------------------------------------------------------------------------------
// Input helpers shared by the direct adapters
// ---------------------------------------------------------------------------------------
export function inputsWithRole(inputs: ResolvedInput[], ...roles: InputRole[]): ResolvedInput[] {
  return inputs.filter((i) => roles.includes(i.role));
}

export function firstInput(inputs: ResolvedInput[], ...roles: InputRole[]): ResolvedInput | undefined {
  for (const role of roles) {
    const hit = inputs.find((i) => i.role === role);
    if (hit) return hit;
  }
  return undefined;
}

/** Image inputs acting as the start frame (explicit start_frame, else a source image). */
export function startFrame(inputs: ResolvedInput[]): ResolvedInput | undefined {
  return firstInput(inputs.filter((i) => i.kind === "image"), "start_frame", "source_image");
}
