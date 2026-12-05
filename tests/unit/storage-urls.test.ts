/**
 * Which URL the S3 driver hands out: a presigned bucket URL by default, this app's signed
 * /api/files URL with S3_SERVE_VIA_APP (a bucket browsers can't reach, like MinIO inside
 * Docker Compose), and S3_PUBLIC_BASE_URL over both.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const S3_ENV = {
  APP_URL: "http://localhost:3999",
  BETTER_AUTH_SECRET: "storage-urls-test-secret-0123456789abcdef",
  S3_BUCKET: "cutprint",
  S3_ENDPOINT: "http://minio:9000",
  S3_REGION: "us-east-1",
  S3_FORCE_PATH_STYLE: "true",
  S3_ACCESS_KEY_ID: "test-key",
  S3_SECRET_ACCESS_KEY: "test-secret",
};
const original = { ...process.env };

/** A fresh S3 driver built from these env vars (env is parsed once per module load). */
async function s3With(extra: Record<string, string> = {}) {
  vi.resetModules();
  Object.assign(process.env, S3_ENV, extra);
  const { S3Storage } = await import("@/server/storage/s3");
  return new S3Storage();
}

afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in original)) delete process.env[k];
  Object.assign(process.env, original);
});

describe("S3 storage URLs", () => {
  const key = "assets/usr_1/a b.png";

  it("presigns bucket URLs by default", async () => {
    const url = new URL(await (await s3With()).signedUrl(key));
    expect(url.origin).toBe("http://minio:9000");
    expect(url.pathname).toBe("/cutprint/assets/usr_1/a%20b.png");
    expect(url.searchParams.get("X-Amz-Signature")).toBeTruthy();
  });

  it("serves through the app's signed /api/files route with S3_SERVE_VIA_APP", async () => {
    const url = new URL(await (await s3With({ S3_SERVE_VIA_APP: "true" })).signedUrl(key));
    expect(url.origin).toBe("http://localhost:3999");
    expect(url.pathname).toBe("/api/files/assets/usr_1/a%20b.png");
    const { checkFileSignature } = await import("@/server/assets/files");
    expect(checkFileSignature(key, url.searchParams.get("exp"), url.searchParams.get("sig"))).toEqual({ ok: true });
  });

  it("prefers S3_PUBLIC_BASE_URL over app-served URLs", async () => {
    const s3 = await s3With({ S3_SERVE_VIA_APP: "true", S3_PUBLIC_BASE_URL: "https://cdn.example.com/" });
    expect(await s3.signedUrl(key)).toBe("https://cdn.example.com/assets/usr_1/a%20b.png");
  });
});
