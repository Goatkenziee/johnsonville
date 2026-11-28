import "server-only";
/**
 * CONTRACT (owner: WP1 core-generation). FFmpeg / sharp helpers. All functions take
 * local file paths (use assetLocalFile for assets) and never touch the DB, except the
 * *Asset helpers which create derived assets.
 */
import type { AssetRow } from "@/server/db/schema";
import { notImplemented } from "@/server/notimpl";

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
export async function runFfmpeg(_args: string[], _opts?: FfmpegRunOptions): Promise<void> {
  return notImplemented("runFfmpeg");
}
export async function probeFile(_path: string): Promise<ProbeResult> {
  return notImplemented("probeFile");
}
/** Extract a frame as PNG: "first", "last" or a timestamp in ms. Returns output path. */
export async function extractFrameToFile(_videoPath: string, _which: "first" | "last" | number, _outPath: string): Promise<string> {
  return notImplemented("extractFrameToFile");
}
/** Extract a frame from a video asset into a new image asset (source "derived"). */
export async function extractFrameAsset(_video: AssetRow, _which: "first" | "last" | number): Promise<AssetRow> {
  return notImplemented("extractFrameAsset");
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
export async function processAsset(_assetId: string): Promise<void> {
  return notImplemented("processAsset");
}
