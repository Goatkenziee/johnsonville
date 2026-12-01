import "server-only";
/**
 * CONTRACT (owner: WP1 core-generation). FFmpeg / sharp helpers. All functions take
 * local file paths (use assetLocalFile for assets) and never touch the DB, except the
 * *Asset helpers which create derived assets.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { assets, type AssetRow } from "@/server/db/schema";
import { env } from "@/server/env";
import { keys, storage } from "@/server/storage";
import { ffprobe, runFfmpegRaw, runProcess } from "./ffmpeg";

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
/** Evenly spaced sample times (seconds) inside a clip, first/last kept off the very edges. */
function sampleTimes(durationSec: number, count: number): number[] {
  const n = Math.max(1, Math.floor(count));
  const end = Math.max(0, durationSec - 0.12);
  if (n === 1) return [end / 2];
  const start = Math.min(0.04, end);
  return Array.from({ length: n }, (_, i) => start + ((end - start) * i) / (n - 1));
}

/**
 * Grab frames at `times` (seconds) from one video in a single ffmpeg run (one fast seek
 * per frame), scaled to `width`, as JPEG buffers in order. Frames that cannot be decoded
 * (e.g. a seek past the last keyframe of a truncated file) fall back to the nearest one.
 */
async function grabFrames(videoPath: string, times: number[], width: number): Promise<Buffer[]> {
  if (!times.length) return [];
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "everreel-frames-"));
  try {
    const args: string[] = [];
    for (const t of times) args.push("-ss", Math.max(0, t).toFixed(3), "-i", videoPath);
    const w = Math.max(16, Math.round(width / 2) * 2);
    times.forEach((_, i) => {
      args.push("-map", `${i}:v:0`, "-frames:v", "1", "-vf", `scale=${w}:-2:flags=bicubic`, "-q:v", "3", path.join(dir, `f${i}.jpg`));
    });
    await runFfmpegRaw(args).catch(() => undefined);
    const got: Array<Buffer | null> = [];
    for (let i = 0; i < times.length; i++) {
      got.push(await fs.readFile(path.join(dir, `f${i}.jpg`)).catch(() => null));
    }
    if (!got.some((b) => b !== null)) {
      // Seeking failed everywhere (odd containers): decode the first frame instead.
      const file = path.join(dir, "first.jpg");
      await runFfmpegRaw(["-i", videoPath, "-frames:v", "1", "-vf", `scale=${w}:-2`, "-q:v", "3", file]).catch(() => undefined);
      got[0] = await fs.readFile(file).catch(() => null);
    }
    if (!got.some((b) => b !== null)) throw new Error(`Could not decode any frame from ${path.basename(videoPath)}`);
    // Missing frames take the nearest decoded neighbour so indices stay aligned with times.
    return got.map((b, i) => {
      if (b) return b;
      for (let d = 1; d < got.length; d++) {
        const near = got[i - d] ?? got[i + d];
        if (near) return near;
      }
      return got.find((x): x is Buffer => !!x)!;
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function escapeSvgText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * N evenly spaced frames per clip tiled into one labelled JPEG (for Claude vision QA /
 * edit review). One row per clip: a header strip "#i · label · duration", then the frames
 * with their timestamps.
 */
export async function contactSheet(videoPaths: string[], opts?: { framesPerClip?: number; width?: number; labels?: string[] }): Promise<Buffer> {
  if (!videoPaths.length) throw new Error("contactSheet needs at least one video");
  const perClip = Math.min(12, Math.max(1, Math.floor(opts?.framesPerClip ?? 4)));
  const sheetWidth = Math.min(4096, Math.max(320, Math.round(opts?.width ?? 1536)));
  const pad = Math.max(4, Math.round(sheetWidth / 192));
  const header = Math.max(18, Math.round(sheetWidth / 48));
  const cellW = Math.floor((sheetWidth - pad * (perClip + 1)) / perClip);
  const font = `font-family="Inter, 'DejaVu Sans', Arial, sans-serif"`;

  const rows: Array<{ height: number; layers: OverlayOptions[] }> = [];
  for (let c = 0; c < videoPaths.length; c++) {
    const file = videoPaths[c]!;
    const probe = await ffprobe(file).catch(() => null);
    const durationSec = (probe?.durationMs ?? 0) / 1000;
    const aspect = probe?.width && probe?.height ? probe.width / probe.height : 16 / 9;
    const cellH = Math.max(16, Math.round(cellW / aspect));
    const rowH = header + cellH + pad;
    const times = probe?.kind === "image" ? [0] : sampleTimes(durationSec, perClip);
    const frames = await grabFrames(file, times, cellW).catch(() => [] as Buffer[]);
    const layers: OverlayOptions[] = [];
    const label = opts?.labels?.[c] ?? path.basename(file);
    const title = `#${c + 1} · ${label}${durationSec ? ` · ${durationSec.toFixed(1)}s` : ""}`;
    const textSize = Math.round(header * 0.58);
    layers.push({
      input: Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${sheetWidth}" height="${header}"><text x="${pad}" y="${Math.round(header * 0.72)}" ${font} font-size="${textSize}" fill="#e8e8e8">${escapeSvgText(title.length > 140 ? `${title.slice(0, 139)}…` : title)}</text></svg>`,
      ),
      left: 0,
      top: 0,
    });
    for (let i = 0; i < times.length; i++) {
      const left = pad + i * (cellW + pad);
      const frame = frames[i];
      const cell = frame
        ? await sharp(frame).resize(cellW, cellH, { fit: "cover" }).jpeg({ quality: 86 }).toBuffer()
        : await sharp({ create: { width: cellW, height: cellH, channels: 3, background: "#331111" } }).jpeg().toBuffer();
      layers.push({ input: cell, left, top: header });
      const t = times[i];
      if (t !== undefined && frame) {
        const ts = Math.max(10, Math.round(cellH * 0.09));
        const tag = `${t.toFixed(1)}s`;
        layers.push({
          input: Buffer.from(
            `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(ts * (tag.length * 0.62 + 1))}" height="${Math.round(ts * 1.5)}"><rect width="100%" height="100%" rx="${Math.round(ts * 0.3)}" fill="#000" fill-opacity="0.6"/><text x="${Math.round(ts * 0.5)}" y="${Math.round(ts * 1.1)}" ${font} font-size="${ts}" fill="#fff">${tag}</text></svg>`,
          ),
          left: left + Math.round(ts * 0.4),
          top: header + Math.round(ts * 0.4),
        });
      }
    }
    rows.push({ height: rowH, layers });
  }

  const totalH = rows.reduce((s, r) => s + r.height, 0) + pad;
  const composite: OverlayOptions[] = [];
  let y = pad;
  for (const row of rows) {
    for (const l of row.layers) composite.push({ ...l, top: (l.top ?? 0) + y, left: l.left ?? 0 });
    y += row.height;
  }
  return sharp({ create: { width: sheetWidth, height: totalH, channels: 3, background: "#101012" } })
    .composite(composite)
    .jpeg({ quality: 84, mozjpeg: true })
    .toBuffer();
}

/** Sample frames of one video as JPEG buffers (start/middle/end by default). */
export async function sampleFrames(videoPath: string, count = 3, width = 768): Promise<Buffer[]> {
  const probe = await ffprobe(videoPath);
  if (probe.kind === "image") {
    return [await sharp(videoPath).rotate().resize({ width, withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()];
  }
  if (!probe.hasVideo) throw new Error("sampleFrames: input has no video stream");
  return grabFrames(videoPath, sampleTimes((probe.durationMs ?? 0) / 1000, count), width);
}

/**
 * Cheap deterministic QA (L1 detectors, docs/research/07 §7.2): black runs ≥ 0.3 s,
 * frozen runs ≥ 0.5 s, hard cuts (scdet score > 20) inside a clip that should be one take,
 * plus probe-level problems. Ratios are fractions of the clip duration.
 */
export async function detectVideoDefects(videoPath: string): Promise<{
  blackRatio: number;
  frozenRatio: number;
  sceneCuts: number;
  durationMs: number;
  issues: string[];
}> {
  const issues: string[] = [];
  const probe = await ffprobe(videoPath).catch((err: unknown) => {
    issues.push(`unreadable file: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`);
    return null;
  });
  if (!probe || !probe.hasVideo) {
    if (probe) issues.push("no video stream");
    return { blackRatio: 0, frozenRatio: 0, sceneCuts: 0, durationMs: probe?.durationMs ?? 0, issues };
  }
  const durationMs = probe.durationMs ?? 0;
  const durationSec = durationMs / 1000;
  if (durationMs < 500) issues.push(`very short clip (${durationMs} ms)`);

  const { stderr } = await runProcess(env.FFMPEG_PATH, [
    "-hide_banner",
    "-nostdin",
    "-i",
    videoPath,
    "-an",
    "-vf",
    "blackdetect=d=0.3:pix_th=0.10,freezedetect=n=0.003:d=0.5,scdet=threshold=10",
    "-f",
    "null",
    "-",
  ]);

  let black = 0;
  for (const m of stderr.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)\s+black_duration:([\d.]+)/g)) {
    const d = Number(m[3]);
    black += d;
    issues.push(`black frames for ${d.toFixed(2)}s at ${Number(m[1]).toFixed(2)}s`);
  }
  // freeze_start may be left open when the clip ends frozen.
  let frozen = 0;
  let openFreeze: number | null = null;
  for (const m of stderr.matchAll(/lavfi\.freezedetect\.freeze_(start|duration|end): ([\d.]+)/g)) {
    const v = Number(m[2]);
    if (m[1] === "start") openFreeze = v;
    else if (m[1] === "duration") {
      frozen += v;
      issues.push(`frozen for ${v.toFixed(2)}s${openFreeze !== null ? ` at ${openFreeze.toFixed(2)}s` : ""}`);
    } else openFreeze = null;
  }
  if (openFreeze !== null && durationSec > openFreeze) {
    const d = durationSec - openFreeze;
    frozen += d;
    issues.push(`frozen for ${d.toFixed(2)}s at ${openFreeze.toFixed(2)}s (until the end)`);
  }
  const cuts: number[] = [];
  for (const m of stderr.matchAll(/lavfi\.scd\.score: ([\d.]+), lavfi\.scd\.time: ([\d.]+)/g)) {
    if (Number(m[1]) > 20) cuts.push(Number(m[2]));
  }
  if (cuts.length) issues.push(`${cuts.length} hard cut(s) inside the clip at ${cuts.map((t) => `${t.toFixed(2)}s`).join(", ")}`);

  const ratio = (v: number) => (durationSec > 0 ? Math.min(1, v / durationSec) : 0);
  return { blackRatio: ratio(black), frozenRatio: ratio(frozen), sceneCuts: cuts.length, durationMs, issues };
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
