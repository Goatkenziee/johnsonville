import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { env, isProduction } from "@/server/env";

/**
 * Root secret for auth, encryption and URL signing.
 * BETTER_AUTH_SECRET wins; otherwise a random secret is generated once and persisted in
 * DATA_DIR/.secret so sessions and encrypted credentials survive restarts (single-node
 * deployments). Multi-node deployments must set BETTER_AUTH_SECRET explicitly.
 */
let cachedRoot: string | null = null;
export function rootSecret(): string {
  if (cachedRoot) return cachedRoot;
  if (env.BETTER_AUTH_SECRET && env.BETTER_AUTH_SECRET.length >= 32) {
    cachedRoot = env.BETTER_AUTH_SECRET;
    return cachedRoot;
  }
  const file = path.resolve(env.DATA_DIR, ".secret");
  try {
    cachedRoot = fs.readFileSync(file, "utf8").trim();
    if (cachedRoot.length >= 32) return cachedRoot;
  } catch {
    /* create below */
  }
  cachedRoot = crypto.randomBytes(48).toString("base64url");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, cachedRoot, { mode: 0o600 });
  if (isProduction) {
    console.warn(
      "[security] BETTER_AUTH_SECRET is not set; generated one in DATA_DIR/.secret. Set it explicitly for multi-instance deployments.",
    );
  }
  return cachedRoot;
}

function deriveKey(purpose: string): Buffer {
  if (purpose === "encryption" && env.ENCRYPTION_KEY) {
    const k = Buffer.from(env.ENCRYPTION_KEY, "base64");
    if (k.length === 32) return k;
  }
  return Buffer.from(
    crypto.hkdfSync("sha256", rootSecret(), "everreel", `everreel:${purpose}`, 32),
  );
}

/** AES-256-GCM encrypt a JSON-serializable value. Output: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptJson(value: unknown): string {
  const key = deriveKey("encryption");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(value), "utf8");
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptJson<T = unknown>(payload: string): T {
  const [v, ivB64, tagB64, ctB64] = payload.split(".");
  if (v !== "v1" || !ivB64 || !tagB64 || !ctB64) throw new Error("Unsupported ciphertext format");
  const key = deriveKey("encryption");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const pt = Buffer.concat([decipher.update(Buffer.from(ctB64, "base64url")), decipher.final()]);
  return JSON.parse(pt.toString("utf8")) as T;
}

/** HMAC signature used for signed file URLs and webhook tokens. */
export function sign(data: string): string {
  return crypto.createHmac("sha256", deriveKey("signing")).update(data).digest("base64url");
}

export function verifySignature(data: string, signature: string): boolean {
  const expected = Buffer.from(sign(data));
  const given = Buffer.from(signature);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

export function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}
