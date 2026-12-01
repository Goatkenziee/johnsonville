import "server-only";
/**
 * The never-ending channel: each published episode is encoded once to MPEG-TS segments
 * (fixed 2 s GOP, 6 s segments, normalized to the channel's resolution / frame rate), then
 * appended to streams/<productionId>/index.m3u8 — an EVENT playlist we write ourselves
 * (FFmpeg's append_list mode emits non-monotonic PROGRAM-DATE-TIME; see research 07 §9).
 *
 * State lives next to the playlist in streams/<productionId>/stream.json (the manifest);
 * the playlist is a pure function of it, so earlier lines never change. Appends are
 * serialized per production (in-process mutex, plus a Postgres advisory lock across
 * processes) and always re-read the manifest from storage inside the lock.
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { and, eq, ne, sql } from "drizzle-orm";
import pLimit from "p-limit";
import { newId } from "@/lib/ids";
import { assetLocalFile, getAsset } from "@/server/assets";
import { db, dbDriver } from "@/server/db";
import { episodes, productions } from "@/server/db/schema";
import { publish } from "@/server/events/bus";
import { badRequest, HttpError, notFound } from "@/server/http";
import { probeFile, runFfmpeg } from "@/server/media";
import { keys, storage } from "@/server/storage";
import { canUseAsset } from "./access";
import { frameRate } from "./graph";
import * as H from "./hls";
import { scratchRoot, sweepStaleScratch } from "./render";

export const PLAYLIST_NAME = "index.m3u8";
const MANIFEST_NAME = "stream.json";
const PLAYLIST_TYPE = "application/vnd.apple.mpegurl";

/** Browser path of a production's channel playlist (served by /api/stream). */
export function streamPlaylistPath(productionId: string): string {
  return `/api/stream/${encodeURIComponent(productionId)}/${PLAYLIST_NAME}`;
}

// ---------------------------------------------------------------------------
// Locking
// ---------------------------------------------------------------------------

const g = globalThis as unknown as { __everreelStreamLocks?: Map<string, Promise<void>> };

async function withProcessLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const locks = (g.__everreelStreamLocks ??= new Map());
  const previous = locks.get(key) ?? Promise.resolve();
  let release: () => void = () => {};
  const current = new Promise<void>((resolve) => (release = resolve));
  const tail = previous.then(
    () => current,
    () => current,
  );
  locks.set(key, tail);
  try {
    await previous.catch(() => undefined);
    return await fn();
  } finally {
    release();
    if (locks.get(key) === tail) locks.delete(key);
  }
}

function advisoryKey(name: string): string {
  const digest = crypto.createHash("sha256").update(name).digest();
  return BigInt.asIntN(64, digest.readBigUInt64BE(0)).toString();
}

/** Serialize stream mutations for one production across requests, jobs and processes. */
async function withStreamLock<T>(productionId: string, fn: () => Promise<T>): Promise<T> {
  return withProcessLock(productionId, async () => {
    if (dbDriver() !== "postgres") return fn(); // PGlite: single process, the mutex suffices
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${advisoryKey(`stream:${productionId}`)}::bigint)`);
      return fn();
    });
  });
}

// ---------------------------------------------------------------------------
// Manifest / playlist storage
// ---------------------------------------------------------------------------

function isManifest(value: unknown): value is H.StreamManifest {
  const m = value as H.StreamManifest | null;
  return (
    !!m &&
    m.version === 1 &&
    typeof m.nextSegment === "number" &&
    Array.isArray(m.episodes) &&
    typeof m.targetDuration === "number"
  );
}

async function readManifest(productionId: string): Promise<H.StreamManifest | null> {
  const s = storage();
  const manifestKey = keys.stream(productionId, MANIFEST_NAME);
  if (await s.stat(manifestKey)) {
    try {
      const parsed: unknown = JSON.parse((await s.getBuffer(manifestKey)).toString("utf8"));
      if (isManifest(parsed)) return parsed;
    } catch {
      /* fall back to the playlist */
    }
  }
  const playlistKey = keys.stream(productionId, PLAYLIST_NAME);
  if (!(await s.stat(playlistKey))) return null;
  // Manifest lost: rebuild it from the playlist (+ the first segment's format).
  const text = (await s.getBuffer(playlistKey)).toString("utf8");
  const recovered = H.manifestFromPlaylist(productionId, text, { width: 0, height: 0, fps: 0 });
  const first = recovered.episodes[0]?.segments[0];
  if (first) {
    const local = await s.toLocalFile(keys.stream(productionId, first.uri)).catch(() => null);
    if (local) {
      try {
        const probe = await probeFile(local.path);
        recovered.width = probe.width ?? 0;
        recovered.height = probe.height ?? 0;
        recovered.fps = probe.fps ?? 0;
      } catch {
        /* unknown format: the next episode defines it */
      } finally {
        await local.cleanup();
      }
    }
  }
  return recovered;
}

async function writeManifest(m: H.StreamManifest): Promise<void> {
  await storage().put(keys.stream(m.productionId, MANIFEST_NAME), Buffer.from(JSON.stringify(m)), {
    contentType: "application/json",
    cacheControl: "no-store",
  });
}

async function writePlaylist(m: H.StreamManifest): Promise<void> {
  await storage().put(keys.stream(m.productionId, PLAYLIST_NAME), Buffer.from(H.renderEventPlaylist(m), "utf8"), {
    contentType: PLAYLIST_TYPE,
    cacheControl: "no-cache",
  });
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

interface StreamFormat {
  width: number;
  height: number;
  fps: number;
}

/** Largest short side the channel is encoded at (viewers stream it; 4K masters stay as MP4). */
const MAX_STREAM_SHORT_SIDE = 1080;

function formatFromProbe(probe: { width: number | null; height: number | null; fps: number | null }): StreamFormat {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const fps = Math.max(12, Math.min(60, probe.fps && Number.isFinite(probe.fps) ? probe.fps : 24));
  const w = probe.width ?? 1280;
  const h = probe.height ?? 720;
  const scale = Math.min(1, MAX_STREAM_SHORT_SIDE / Math.min(w, h));
  return {
    width: even(w * scale),
    height: even(h * scale),
    fps: Math.round(fps * 1000) / 1000,
  };
}

function formatUsable(m: H.StreamManifest): boolean {
  return m.width > 0 && m.height > 0 && m.fps > 0;
}

interface LocalSegment {
  file: string;
  duration: number;
}

/** Encode a video into a VOD HLS rendition (TS segments) with the channel's format. */
async function encodeEpisode(
  srcPath: string,
  hasAudio: boolean,
  format: StreamFormat,
  dir: string,
  signal?: AbortSignal,
  durationMs?: number,
): Promise<LocalSegment[]> {
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  const { width: W, height: H_ } = format;
  const rate = frameRate(format.fps);
  const gop = String(Math.max(1, Math.round(rate.value * H.HLS_GOP_SEC)));
  const maxrate = Math.round(Math.max(800_000, Math.min(25_000_000, W * H_ * rate.value * 0.11)));
  await runFfmpeg(
    [
      "-i",
      srcPath,
      ...(hasAudio ? [] : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]),
      "-map",
      "0:v:0",
      "-map",
      hasAudio ? "0:a:0" : "1:a:0",
      "-vf",
      `scale=${W}:${H_}:force_original_aspect_ratio=decrease,pad=${W}:${H_}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${rate.expr},format=yuv420p`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-profile:v",
      "high",
      "-crf",
      "21",
      "-maxrate",
      String(maxrate),
      "-bufsize",
      String(maxrate * 2),
      "-g",
      gop,
      "-keyint_min",
      gop,
      "-sc_threshold",
      "0",
      "-force_key_frames",
      `expr:gte(t,n_forced*${H.HLS_GOP_SEC})`,
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-ar",
      "48000",
      "-ac",
      "2",
      ...(hasAudio ? [] : ["-shortest"]),
      "-f",
      "hls",
      "-hls_time",
      String(H.HLS_SEGMENT_SEC),
      "-hls_playlist_type",
      "vod",
      "-hls_segment_type",
      "mpegts",
      "-hls_flags",
      "independent_segments",
      "-hls_segment_filename",
      path.join(dir, "s_%06d.ts"),
      path.join(dir, "vod.m3u8"),
    ],
    { signal, durationMs },
  );
  const parsed = H.parseMediaPlaylist(await fs.readFile(path.join(dir, "vod.m3u8"), "utf8"));
  if (!parsed.segments.length) throw new Error("HLS packaging produced no segments");
  return parsed.segments.map((s) => ({ file: path.join(dir, path.basename(s.uri)), duration: s.duration }));
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface PublishArgs {
  productionId: string;
  episodeId: string;
  videoAssetId: string;
  title?: string;
  signal?: AbortSignal;
}

export interface PublishResult {
  firstSegment: number;
  segmentCount: number;
}

async function loadProduction(productionId: string) {
  const [prod] = await db
    .select({ id: productions.id, userId: productions.userId, streamStatus: productions.streamStatus })
    .from(productions)
    .where(eq(productions.id, productionId))
    .limit(1);
  return prod ?? null;
}

async function recordPublished(userId: string, args: PublishArgs, result: PublishResult) {
  await db
    .update(episodes)
    .set({ hlsFirstSegment: result.firstSegment, hlsSegmentCount: result.segmentCount, updatedAt: sql`now()` })
    .where(and(eq(episodes.id, args.episodeId), eq(episodes.productionId, args.productionId)));
  await db
    .update(productions)
    .set({ streamStatus: "live", updatedAt: sql`now()` })
    .where(and(eq(productions.id, args.productionId), ne(productions.streamStatus, "ended")));
  publish({
    type: "episode.updated",
    userId,
    id: args.episodeId,
    data: { productionId: args.productionId, hlsFirstSegment: result.firstSegment, hlsSegmentCount: result.segmentCount },
  });
  publish({ type: "production.updated", userId, id: args.productionId, data: { streamStatus: "live" } });
}

function streamEndedError(): HttpError {
  return new HttpError(409, "The live channel for this production has ended", "stream_ended");
}

/**
 * Append a rendered episode to the production's EVENT playlist. Idempotent per
 * (episodeId, videoAssetId): publishing the same render again returns the existing
 * bookkeeping; a different asset for the same episode (a director's cut) is appended as a
 * new run. Throws HttpError 409 `stream_ended` after endStream().
 */
export async function publishToStream(args: PublishArgs): Promise<PublishResult> {
  const prod = await loadProduction(args.productionId);
  if (!prod) throw notFound("Production");
  const asset = await getAsset(args.videoAssetId);
  if (!asset) throw notFound("Video asset");
  if (asset.kind !== "video") throw badRequest("Only video assets can be published to the stream");
  if (!canUseAsset(asset, prod.userId)) throw new HttpError(403, "The video asset belongs to another user", "forbidden");

  const findExisting = (m: H.StreamManifest | null) =>
    m?.episodes.find((e) => e.episodeId === args.episodeId && e.videoAssetId === args.videoAssetId) ?? null;
  const before = await readManifest(args.productionId);
  if (before?.ended) throw streamEndedError();
  const already = findExisting(before);
  if (already) {
    const result = { firstSegment: already.firstSegment, segmentCount: already.segmentCount };
    await recordPublished(prod.userId, args, result);
    return result;
  }

  await sweepStaleScratch();
  const work = path.join(scratchRoot(), `hls-${newId("h")}`);
  const local = await assetLocalFile(asset);
  try {
    const probe = await probeFile(local.path);
    if (!probe.hasVideo) throw badRequest("The video asset has no video stream");
    let format: StreamFormat = before && formatUsable(before) ? before : formatFromProbe(probe);
    let segments = await encodeEpisode(local.path, probe.hasAudio, format, path.join(work, "a"), args.signal, probe.durationMs ?? undefined);

    const result = await withStreamLock(args.productionId, async () => {
      const current = await readManifest(args.productionId);
      if (current?.ended) throw streamEndedError();
      const dup = findExisting(current);
      if (dup) return { firstSegment: dup.firstSegment, segmentCount: dup.segmentCount };
      const m = current ?? H.emptyManifest(args.productionId, format);
      if (!formatUsable(m)) Object.assign(m, { width: format.width, height: format.height, fps: format.fps });
      if (m.width !== format.width || m.height !== format.height || m.fps !== format.fps) {
        // Another process established the channel format first: conform to it.
        format = { width: m.width, height: m.height, fps: m.fps };
        segments = await encodeEpisode(local.path, probe.hasAudio, format, path.join(work, "b"), args.signal, probe.durationMs ?? undefined);
      }
      const first = m.nextSegment;
      const s = storage();
      const entrySegments: H.HlsSegment[] = segments.map((seg, i) => ({ uri: H.segmentName(first + i), duration: seg.duration }));
      const upload = pLimit(6);
      await Promise.all(
        segments.map((seg, i) =>
          upload(() =>
            s.putFile(keys.stream(args.productionId, entrySegments[i]!.uri), seg.file, {
              contentType: "video/mp2t",
              cacheControl: "max-age=31536000, immutable",
            }),
          ),
        ),
      );
      const durationSec = entrySegments.reduce((sum, seg) => sum + seg.duration, 0);
      m.episodes.push({
        episodeId: args.episodeId,
        videoAssetId: args.videoAssetId,
        title: args.title?.trim() || asset.title || null,
        firstSegment: first,
        segmentCount: entrySegments.length,
        durationSec: Math.round(durationSec * 1000) / 1000,
        programDateTime: H.nextProgramDateTime(m),
        publishedAt: new Date().toISOString(),
        segments: entrySegments,
      });
      m.nextSegment = first + entrySegments.length;
      // Manifest first: if we crash before the playlist write, the next append re-renders it.
      await writeManifest(m);
      await writePlaylist(m);
      return { firstSegment: first, segmentCount: entrySegments.length };
    });
    await recordPublished(prod.userId, args, result);
    return result;
  } finally {
    await local.cleanup().catch(() => {});
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

/** Finish the channel: append #EXT-X-ENDLIST (idempotent) and mark the production's stream ended. */
export async function endStream(productionId: string): Promise<void> {
  await withStreamLock(productionId, async () => {
    const m = await readManifest(productionId);
    if (m?.ended) return;
    const manifest = m ?? H.emptyManifest(productionId, { width: 0, height: 0, fps: 0 });
    manifest.ended = true;
    manifest.endedAt = new Date().toISOString();
    await writeManifest(manifest);
    // A playlist with no segments would be unplayable; only finish one that exists.
    if (manifest.episodes.length) await writePlaylist(manifest);
  });
  const prod = await loadProduction(productionId);
  if (prod) {
    await db
      .update(productions)
      .set({ streamStatus: "ended", updatedAt: sql`now()` })
      .where(eq(productions.id, productionId));
    publish({ type: "production.updated", userId: prod.userId, id: productionId, data: { streamStatus: "ended" } });
  }
}

export interface StreamState {
  /** At least one episode has been appended (the playlist exists). */
  exists: boolean;
  ended: boolean;
  playlistPath: string;
  totalDurationSec: number;
  episodes: Array<{
    episodeId: string;
    videoAssetId: string;
    title: string | null;
    firstSegment: number;
    segmentCount: number;
    durationSec: number;
    publishedAt: string;
  }>;
}

/** Channel summary for the Director / watch pages. */
export async function getStreamState(productionId: string): Promise<StreamState> {
  const m = await readManifest(productionId);
  const eps = m?.episodes ?? [];
  return {
    exists: eps.length > 0,
    ended: m?.ended ?? false,
    playlistPath: streamPlaylistPath(productionId),
    totalDurationSec: eps.reduce((s, e) => s + e.durationSec, 0),
    episodes: eps.map((e) => ({
      episodeId: e.episodeId,
      videoAssetId: e.videoAssetId,
      title: e.title,
      firstSegment: e.firstSegment,
      segmentCount: e.segmentCount,
      durationSec: e.durationSec,
      publishedAt: e.publishedAt,
    })),
  };
}

/** Remove every stream file of a production (call when deleting the production). */
export async function deleteStream(productionId: string): Promise<void> {
  await withStreamLock(productionId, () => storage().deletePrefix(`streams/${productionId}/`));
}
