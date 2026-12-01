import "server-only";
/**
 * Higgsfield webhook signature verification (Standard Webhooks, research 04 §2.9):
 * signature = base64(HMAC-SHA256(base64decode(secret without "whsec_"), `${id}.${ts}.${body}`)),
 * header `webhook-signature` holds one or more space-separated `v1,<base64>` values (two
 * during secret rotation). Timestamps more than 5 minutes off are rejected.
 *
 * The webhook route also authenticates our own signed `?job=&sig=` query, so this check is
 * an additional layer for deployments that configure the account's `whsec_` secret.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export interface StandardWebhookInput {
  id: string | null | undefined;
  timestamp: string | null | undefined;
  signature: string | null | undefined;
  /** Raw request body exactly as received. */
  body: string;
  /** Account secret, "whsec_<base64>". */
  secret: string;
  toleranceSec?: number;
  /** Current time in ms (tests). */
  now?: number;
}

export function signStandardWebhook(secret: string, id: string, timestamp: string, body: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  return createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
}

export function verifyStandardWebhook(input: StandardWebhookInput): boolean {
  const { id, timestamp, signature, body, secret } = input;
  if (!id || !timestamp || !signature || !secret || !/^\d+$/.test(timestamp)) return false;
  const now = (input.now ?? Date.now()) / 1000;
  if (Math.abs(now - Number(timestamp)) > (input.toleranceSec ?? 300)) return false;
  const expected = Buffer.from(signStandardWebhook(secret, id, timestamp, body), "base64");
  return signature.split(" ").some((part) => {
    const [version, b64] = part.split(",", 2);
    if (version !== "v1" || !b64) return false;
    const given = Buffer.from(b64, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** Verify a Next.js Request's headers + raw body against the account webhook secret. */
export function verifyHiggsfieldWebhook(headers: Headers, rawBody: string, secret: string, now?: number): boolean {
  return verifyStandardWebhook({
    id: headers.get("webhook-id"),
    timestamp: headers.get("webhook-timestamp"),
    signature: headers.get("webhook-signature"),
    body: rawBody,
    secret,
    now,
  });
}

export interface HiggsfieldWebhookPayload {
  request_id: string;
  status: string;
  error?: unknown;
  expires_at?: string;
  payload?: Record<string, unknown> | null;
}

export function parseHiggsfieldWebhook(rawBody: string): HiggsfieldWebhookPayload | null {
  try {
    const j = JSON.parse(rawBody) as Partial<HiggsfieldWebhookPayload>;
    return typeof j.request_id === "string" && typeof j.status === "string" ? (j as HiggsfieldWebhookPayload) : null;
  } catch {
    return null;
  }
}
