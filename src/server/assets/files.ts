import "server-only";
/**
 * Serving stored blobs for signed URLs (`/api/files/<key>?exp&sig`): local storage, and S3
 * when S3_SERVE_VIA_APP is set.
 * Verifies the HMAC + expiry, then streams with HTTP Range support (video seeking),
 * correct content type and cache headers.
 */
import crypto from "node:crypto";
import path from "node:path";
import { Readable } from "node:stream";
import { storage, mimeFromExt } from "@/server/storage";
import { fileUrlSignature } from "@/server/storage/local";

const MAX_CACHE_SEC = 7 * 24 * 3600;
/** Types a browser could execute if navigated to directly: always downloaded. */
const ACTIVE_CONTENT = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/xml|text\/xml|application\/javascript|text\/javascript)/i;

export type ByteRange = { start: number; end: number };

/** Parse a single `bytes=` range. Multi-range requests are served whole (RFC 9110 allows it). */
export function parseRange(header: string | null, size: number): ByteRange | "unsatisfiable" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return "unsatisfiable";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return "unsatisfiable";
  return { start, end };
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export type FileAccess = { ok: true } | { ok: false; status: 403; message: string };

/** Validate `exp` (unix seconds) + `sig` for `key`. */
export function checkFileSignature(key: string, exp: string | null, sig: string | null, now = Date.now()): FileAccess {
  if (!exp || !sig || !/^\d{1,12}$/.test(exp)) return { ok: false, status: 403, message: "Missing or malformed signature" };
  const expNum = Number(exp);
  if (!safeEqual(fileUrlSignature(key, expNum), sig)) return { ok: false, status: 403, message: "Invalid signature" };
  if (expNum * 1000 < now) return { ok: false, status: 403, message: "This link has expired" };
  return { ok: true };
}

/** Catch-all route segments -> storage key (segments may arrive still percent-encoded). */
export function keyFromSegments(segments: string[] | string | undefined): string | null {
  const list = Array.isArray(segments) ? segments : segments ? [segments] : [];
  if (!list.length) return null;
  const decoded = list.map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  if (decoded.some((s) => !s || s === "." || s === ".." || s.includes("/") || s.includes("\\") || s.includes("\0"))) return null;
  return decoded.join("/");
}

function errorText(status: number, message: string): Response {
  return new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

/** Full GET/HEAD response for a signed storage key. */
export async function serveSignedFile(req: Request, key: string | null): Promise<Response> {
  if (!key) return errorText(404, "Not found");
  const url = new URL(req.url);
  const exp = url.searchParams.get("exp");
  const access = checkFileSignature(key, exp, url.searchParams.get("sig"));
  if (!access.ok) return errorText(access.status, access.message);

  const s = storage();
  const stat = await s.stat(key).catch(() => null);
  if (!stat) return errorText(404, "Not found");
  const size = stat.size;
  const type = stat.contentType || mimeFromExt(path.extname(key));
  const maxAge = Math.max(0, Math.min(MAX_CACHE_SEC, Number(exp) - Math.floor(Date.now() / 1000)));
  const download = url.searchParams.get("download") === "1" || ACTIVE_CONTENT.test(type);
  const filename = path.basename(key).replace(/[^\w.-]+/g, "_");
  const headers: Record<string, string> = {
    "content-type": type,
    "accept-ranges": "bytes",
    // no-transform: compression middleware / proxies must not re-encode (breaks Range).
    "cache-control": `private, max-age=${maxAge}, immutable, no-transform`,
    "x-content-type-options": "nosniff",
    "content-disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
  };

  const range = parseRange(req.headers.get("range"), size);
  if (range === "unsatisfiable") {
    return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
  }
  const status = range ? 206 : 200;
  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  headers["content-length"] = String(size === 0 ? 0 : end - start + 1);
  if (range) headers["content-range"] = `bytes ${start}-${end}/${size}`;
  if (req.method === "HEAD" || size === 0) return new Response(null, { status, headers });

  const nodeStream = await s.get(key, range ? { start, end } : undefined);
  // Abort the file read when the client goes away (seeking spawns many short requests).
  req.signal?.addEventListener("abort", () => nodeStream.destroy(), { once: true });
  const body = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, { status, headers });
}
