import "server-only";
/**
 * Higgsfield REST client (api.higgsfield.ai, research 04 §2 / §7.2).
 * Auth `Authorization: Key <id>:<secret>`; submits carry `Idempotency-Key` (our generation
 * id, so retries never double-charge) and `hf_webhook`; uploads use generate-upload-url.
 * Outputs expire 7 days after completion (we copy them into our storage immediately).
 */
import { ProviderError } from "../types";

export const HIGGSFIELD_API = "https://api.higgsfield.ai";

export type HfStatus = "queued" | "in_progress" | "completed" | "failed" | "nsfw" | "canceled";

export interface HfStatusBody extends Record<string, unknown> {
  status: string;
  request_id?: string;
  error?: unknown;
  expires_at?: string;
}

export function normalizeHfStatus(s: unknown): HfStatus {
  const v = typeof s === "string" ? s.toLowerCase() : "";
  if (v === "cancelled" || v === "canceled") return "canceled";
  if (v === "queued" || v === "completed" || v === "failed" || v === "nsfw") return v;
  // New intermediate stages may appear: treat as running.
  return "in_progress";
}

export function higgsfieldCredential(credentials: Record<string, string>): string {
  const combined = credentials.key?.trim();
  const cred = combined && combined.includes(":") ? combined : credentials.keyId && credentials.keySecret ? `${credentials.keyId.trim()}:${credentials.keySecret.trim()}` : "";
  if (!/^[^:\s]+:[^:\s]+$/.test(cred)) throw new ProviderError("Higgsfield credentials must be an API key id and secret", false, 401);
  return cred;
}

/** Model paths: segments of ^[A-Za-z0-9][A-Za-z0-9._-]*$, never a reserved first segment. */
export function assertModelPath(p: string): string {
  const segments = p.split("/");
  const reserved = new Set(["requests", "files", "estimate", "models", "v1"]);
  if (!segments.length || reserved.has(segments[0]!) || !segments.every((s) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s))) {
    throw new ProviderError(`Invalid Higgsfield model path: ${p}`, false);
  }
  return p;
}

function errorDetail(text: string): { detail: string; code?: string; retryAfterSec?: number } {
  try {
    const b = JSON.parse(text) as { detail?: unknown; code?: string };
    const d = b.detail;
    if (typeof d === "string") return { detail: d, code: b.code };
    if (Array.isArray(d)) {
      return {
        detail: d.map((x: { loc?: unknown[]; msg?: string }) => `${(x.loc ?? []).filter((l) => l !== "body").join(".")}: ${x.msg ?? "invalid"}`).join("; "),
        code: b.code,
      };
    }
    if (d && typeof d === "object") {
      const o = d as { code?: string; message?: string; retry_after_seconds?: number };
      return { detail: o.message ?? JSON.stringify(o), code: o.code ?? b.code, retryAfterSec: o.retry_after_seconds };
    }
    return { detail: text.slice(0, 300), code: b.code };
  } catch {
    return { detail: text.slice(0, 300) };
  }
}

/** Map an HTTP error to ProviderError per research 04 §2.10 (status + code, not message text). */
export async function higgsfieldError(res: Response, context: string): Promise<ProviderError> {
  const text = await res.text().catch(() => "");
  const { detail, code } = errorDetail(text);
  const s = res.status;
  const busy = s === 429 || (s === 400 && /Maximum number of concurrent requests/i.test(detail));
  let message = detail || `HTTP ${s}`;
  if (s === 401 || (s === 403 && /api_key_(expired|disabled)/.test(code ?? ""))) message = `invalid or expired Higgsfield API key (${message})`;
  else if (s === 403) message = `Higgsfield balance too low (${message})`;
  else if (s === 422 && /Idempotency-Key/i.test(detail)) message = `idempotency key reused with different parameters (${message})`;
  const retryable = busy || s === 423 || s >= 500;
  const cid = res.headers.get("x-correlation-id");
  return new ProviderError(`Higgsfield ${context} failed (${s}${code ? ` ${code}` : ""}): ${message}${cid ? ` [correlation ${cid}]` : ""}`.slice(0, 1000), retryable, s);
}

export class HiggsfieldClient {
  constructor(
    private readonly credential: string,
    private readonly baseUrl = HIGGSFIELD_API,
  ) {}

  private async send(method: string, pathAndQuery: string, body?: unknown, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${pathAndQuery}`, {
        method,
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
        headers: {
          Authorization: `Key ${this.credential}`,
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new ProviderError(`Higgsfield ${method} ${pathAndQuery.split("?")[0]}: network error (${err instanceof Error ? err.message : String(err)})`, true);
    }
    return res;
  }

  async submit(
    modelPath: string,
    input: Record<string, unknown>,
    o: { idempotencyKey: string; webhookUrl?: string; expiresAfterSec?: number; signal?: AbortSignal },
  ): Promise<{ requestId: string; status: HfStatus; expiresAfter?: number; correlationId?: string }> {
    const q = o.webhookUrl ? `?hf_webhook=${encodeURIComponent(o.webhookUrl)}` : "";
    const res = await this.send(
      "POST",
      `/${assertModelPath(modelPath)}${q}`,
      input,
      { "Idempotency-Key": o.idempotencyKey.slice(0, 255), ...(o.expiresAfterSec ? { "Hf-Expires-After": String(o.expiresAfterSec) } : {}) },
      o.signal,
    );
    if (!res.ok) throw await higgsfieldError(res, `submit to ${modelPath}`);
    const j = (await res.json()) as { request_id?: string; status?: string; expires_after?: number };
    if (!j.request_id) throw new ProviderError("Higgsfield submit response had no request_id", true, res.status);
    return { requestId: j.request_id, status: normalizeHfStatus(j.status), expiresAfter: j.expires_after, correlationId: res.headers.get("x-correlation-id") ?? undefined };
  }

  async status(requestId: string, signal?: AbortSignal): Promise<HfStatusBody> {
    const res = await this.send("GET", `/requests/${encodeURIComponent(requestId)}/status`, undefined, {}, signal);
    if (!res.ok) throw await higgsfieldError(res, "status");
    return (await res.json()) as HfStatusBody;
  }

  /** "canceled" when it was still queued (refunded); "already_started" once processing began. */
  async cancel(requestId: string, signal?: AbortSignal): Promise<"canceled" | "already_started"> {
    const res = await this.send("POST", `/requests/${encodeURIComponent(requestId)}/cancel`, undefined, {}, signal);
    if (res.ok) return "canceled";
    if (res.status === 400) return "already_started";
    throw await higgsfieldError(res, "cancel");
  }

  /** Erase prompt, params and files on Higgsfield after we copied the outputs (privacy). */
  async deleteData(requestId: string): Promise<void> {
    const res = await this.send("DELETE", `/requests/${encodeURIComponent(requestId)}`);
    if (!res.ok && res.status !== 404 && res.status !== 409) throw await higgsfieldError(res, "delete");
  }

  /** Free exact quote for a submit body. */
  async estimate(modelPath: string, input: Record<string, unknown>): Promise<{ usd: string; credits?: string }> {
    const res = await this.send("POST", `/estimate/${assertModelPath(modelPath)}`, input);
    if (!res.ok) throw await higgsfieldError(res, "estimate");
    return (await res.json()) as { usd: string; credits?: string };
  }

  /** Upload bytes via a presigned slot; returns the public URL to pass as *_url input. */
  async upload(bytes: Buffer, contentType: string, signal?: AbortSignal): Promise<string> {
    const res = await this.send("POST", "/files/generate-upload-url", { content_type: contentType }, {}, signal);
    if (!res.ok) throw await higgsfieldError(res, "upload slot");
    const slot = (await res.json()) as { public_url?: string; upload_url?: string; upload_headers?: Record<string, string> };
    if (!slot.upload_url?.startsWith("https://") || !slot.public_url) throw new ProviderError("Higgsfield returned an invalid upload slot", true);
    let put: Response;
    try {
      // Exactly the slot's headers, never Authorization (extra headers break the S3 signature).
      put = await fetch(slot.upload_url, { method: "PUT", body: new Uint8Array(bytes), redirect: "error", headers: slot.upload_headers ?? { "Content-Type": contentType }, signal });
    } catch (err) {
      throw new ProviderError(`Higgsfield upload: network error (${err instanceof Error ? err.message : String(err)})`, true);
    }
    if (!put.ok) throw new ProviderError(`Higgsfield upload PUT failed (${put.status})`, put.status >= 500, put.status);
    return slot.public_url;
  }

  /** Free authenticated call used to validate a key. */
  async check(): Promise<{ ok: boolean; message?: string }> {
    const res = await this.send("GET", "/models/higgsfield/genjutsu/restyle/v1.0/presets");
    if (res.ok) return { ok: true, message: "Higgsfield key is valid" };
    const err = await higgsfieldError(res, "key check");
    // Any other 403 means the key works but the balance is empty.
    if (res.status === 403 && /balance/.test(err.message)) return { ok: true, message: "Key is valid, but the Higgsfield balance is too low" };
    return { ok: false, message: err.message };
  }
}
