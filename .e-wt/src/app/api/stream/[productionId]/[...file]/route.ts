import crypto from "node:crypto";
import { Readable } from "node:stream";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { productions } from "@/server/db/schema";
import { isStreamFileName } from "@/server/editor/hls";
import { forbidden, HttpError, notFound, publicRoute } from "@/server/http";
import { keys, storage } from "@/server/storage";

const PLAYLIST_TYPE = "application/vnd.apple.mpegurl";
const SEGMENT_TYPE = "video/mp2t";

function parseRange(header: string | null, size: number): { start: number; end: number } | "invalid" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return "invalid";
  let start: number;
  let end: number;
  if (!m[1]) {
    // Suffix range: the last N bytes.
    const n = Number(m[2]);
    if (n <= 0) return "invalid";
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start > end || start >= size) return "invalid";
  return { start, end };
}

/**
 * GET /api/stream/:productionId/index.m3u8 | seg_NNNNNN.ts — the production's live HLS
 * channel. Readable by the owner, or by anyone when the production is public. The playlist
 * is never cached (it grows); segments are immutable.
 */
export const GET = publicRoute<{ productionId: string; file: string[] }>(async (req, { params, principal }) => {
  const name = (params.file ?? []).join("/");
  if (!isStreamFileName(name)) throw notFound("Stream file");
  const [prod] = await db
    .select({ userId: productions.userId, isPublic: productions.isPublic })
    .from(productions)
    .where(eq(productions.id, params.productionId))
    .limit(1);
  if (!prod) throw notFound("Stream");
  if (!prod.isPublic && principal?.user.id !== prod.userId) {
    if (!principal) throw new HttpError(401, "Sign in to watch this stream", "unauthorized");
    throw forbidden("This stream is private");
  }

  const s = storage();
  const key = keys.stream(params.productionId, name);
  const stat = await s.stat(key);
  if (!stat) throw notFound(name === "index.m3u8" ? "Stream" : "Segment");
  const cors: Record<string, string> = prod.isPublic ? { "access-control-allow-origin": "*" } : {};

  if (name === "index.m3u8") {
    const body = await s.getBuffer(key);
    const etag = `"${crypto.createHash("sha1").update(body).digest("hex").slice(0, 24)}"`;
    const headers = {
      "content-type": PLAYLIST_TYPE,
      "cache-control": "no-cache",
      etag,
      ...cors,
    };
    if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return new Response(new Uint8Array(body), { status: 200, headers: { ...headers, "content-length": String(body.length) } });
  }

  const headers: Record<string, string> = {
    "content-type": SEGMENT_TYPE,
    "cache-control": `${prod.isPublic ? "public" : "private"}, max-age=31536000, immutable`,
    "accept-ranges": "bytes",
    ...cors,
  };
  const range = parseRange(req.headers.get("range"), stat.size);
  if (range === "invalid") {
    return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${stat.size}` } });
  }
  const nodeStream = await s.get(key, range ?? undefined);
  const body = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;
  if (range) {
    return new Response(body, {
      status: 206,
      headers: {
        ...headers,
        "content-range": `bytes ${range.start}-${range.end}/${stat.size}`,
        "content-length": String(range.end - range.start + 1),
      },
    });
  }
  return new Response(body, { status: 200, headers: { ...headers, "content-length": String(stat.size) } });
});
