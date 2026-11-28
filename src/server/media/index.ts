import "server-only";
/**
 * CONTRACT (owner: WP1 core-generation). FFmpeg / sharp helpers. All functions take
 * local file paths (use assetLocalFile for assets) and never touch the DB, except the
 * *Asset helpers which create derived assets.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { assets, type AssetRow } from "@/server/db/schema";
import { keys, storage } from "@/server/storage";
import { notImplemented } from "@/server/notimpl";
import { ffprobe, runFfmpegRaw } from "./ffmpeg";

export interface ProbeResult {
  kind: "image" | "video" | "audio" | "unknown";
  mime: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  fps: number | null;
  hasAudio: boolean;
  hasVideo: boolean;
  codec: string | null;
}

export interface FfmpegRunOptions {
  /** Total duration (ms) for progress computation. */
  durationMs?: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  cwd?: string;
}

/** Run ffmpeg with args (no shell). Rejects with stderr tail on non-zero exit. */
export async function runFfmpeg(args: string[], opts?: FfmpegRunOptions): Promise<void> {
  return runFfmpegRaw(args, opts);
}
export async function probeFile(filePath: string): Promise<ProbeResult> {
  return ffprobe(filePath);
}
/** Extract a frame as PNG: "first", "last" or a timestamp in ms. Returns output path. */
export async function extractFrameToFile(videoPath: string, which: "first" | "last" | number, outPath: string): Promise<string> {
  if (which === "last") {
    // -sseof seeks relative to the end; grab the final decodable frame.
    await runFfmpegRaw(["-sseof", "-0.25", "-i", videoPath, "-update", "1", "-frames:v", "1", outPath]).catch(async () => {
      const probe = await ffprobe(videoPath);
      const t = Math.max(0, ((probe.durationMs ?? 0) - 80) / 1000);
      await runFfmpegRaw(["-ss", t.toFixed(3), "-i", videoPath, "-frames:v", "1", outPath]);
    });
  } else {
    const t = which === "first" ? 0 : Math.max(0, which) / 1000;
    await runFfmpegRaw(["-ss", t.toFixed(3), "-i", videoPath, "-frames:v", "1", outPath]);
  }
  return outPath;
}
/** Extract a frame from a video asset into a new image asset (source "derived"). */
export async function extractFrameAsset(video: AssetRow, which: "first" | "last" | number): Promise<AssetRow> {
  const { createAssetFromFile, assetLocalFile } = await import("@/server/assets");
  const src = await assetLocalFile(video);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "everreel-frame-"));
  try {
    const out = path.join(dir, "frame.png");
    await extractFrameToFile(src.path, which, out);
    const meta = await sharp(out).metadata();
    return await createAssetFromFile(out, {
      userId: video.userId,
      kind: "image",
      mime: "image/png",
      source: "derived",
      productionId: video.productionId,
      width: meta.width ?? null,
      height: meta.height ?? null,
      metadata: { derivedFrom: video.id, frame: which },
      processNow: true,
    });
  } finally {
    await src.cleanup();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
/** N evenly spaced frames tiled into one JPEG (for Claude vision QA / edit review). */
export async function contactSheet(_videoPaths: string[], _opts?: { framesPerClip?: number; width?: number; labels?: string[] }): Promise<Buffer> {
  return notImplemented("contactSheet");
}
/** Sample frames of one video as JPEG buffers (start/middle/end by default). */
export async function sampleFrames(_videoPath: string, _count?: number, _width?: number): Promise<Buffer[]> {
  return notImplemented("sampleFrames");
}
/** Cheap deterministic QA: black frames, frozen frames, hard cuts, duration mismatch. */
export async function detectVideoDefects(_videoPath: string): Promise<{
  blackRatio: number;
  frozenRatio: number;
  sceneCuts: number;
  durationMs: number;
  issues: string[];
}> {
  return notImplemented("detectVideoDefects");
}
/** Create thumbnail (webp) and, for video, poster (jpg) for an asset; updates the row. */
export async function processAsset(assetId: string): Promise<void> {
  const [asset] = await db.select().from(assets).where(eq(assets.id, assetId)).limit(1);
  if (!asset) return;
  const s = storage();
  const local = await s.toLocalFile(asset.storageKey);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "everreel-proc-"));
  try {
    const update: Partial<typeof assets.$inferInsert> = {};
    if (asset.kind === "image" || asset.kind === "video" || asset.kind === "audio") {
      const probe = await ffprobe(local.path).catch(() => null);
      if (probe) {
        update.width = probe.width ?? asset.width;
        update.height = probe.height ?? asset.height;
        update.durationMs = probe.durationMs ?? asset.durationMs;
        update.fps = probe.fps;
        update.hasAudio = probe.hasAudio;
      }
    }
    let stillPath: string | null = null;
    if (asset.kind === "image") stillPath = local.path;
    if (asset.kind === "video") {
      const posterPath = path.join(dir, "poster.jpg");
      const dur = update.durationMs ?? asset.durationMs ?? 0;
      await extractFrameToFile(local.path, dur > 1500 ? Math.min(1000, dur / 3) : "first", posterPath).catch(() => null);
      try {
        await fs.access(posterPath);
        const posterKey = keys.poster(asset.storageKey);
        await s.put(posterKey, await sharp(posterPath).jpeg({ quality: 84 }).toBuffer(), { contentType: "image/jpeg" });
        update.posterKey = posterKey;
        stillPath = posterPath;
      } catch {
        /* no poster */
      }
    }
    if (stillPath) {
      const thumbKey = keys.thumbnail(asset.storageKey);
      const thumb = await sharp(stillPath).rotate().resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
      await s.put(thumbKey, thumb, { contentType: "image/webp" });
      update.thumbnailKey = thumbKey;
      if (asset.kind === "image" && (!update.width || !update.height)) {
        const meta = await sharp(stillPath).metadata();
        update.width = meta.width ?? null;
        update.height = meta.height ?? null;
      }
    }
    if (Object.keys(update).length) await db.update(assets).set(update).where(eq(assets.id, assetId));
  } finally {
    await local.cleanup();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
