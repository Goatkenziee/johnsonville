import "server-only";
/**
 * User uploads: stream the multipart file to a temp file, detect what it really is with
 * ffprobe/sharp (never trust the declared type), and store it as an `upload` asset.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { db } from "@/server/db";
import { projects, type AssetRow } from "@/server/db/schema";
import { env } from "@/server/env";
import { HttpError } from "@/server/http";
import { probeFile } from "@/server/media";
import type { AssetKind } from "@/lib/types/generation";
import { createAssetFromFile } from "./index";

const SUBTITLE_EXT: Record<string, string> = { ".vtt": "text/vtt", ".srt": "application/x-subrip" };
const DECLARED_OK: Record<"image" | "video" | "audio", RegExp> = {
  image: /^image\/(png|jpeg|webp|gif|avif)$/,
  video: /^video\/(mp4|webm|quicktime)$/,
  audio: /^audio\/(mpeg|mp3|wav|x-wav|ogg|aac|mp4|flac|webm)$/,
};

export function maxUploadBytes(): number {
  return env.MAX_UPLOAD_MB * 1024 * 1024;
}

function cleanTitle(name: string): string {
  const base = path.basename(name).replace(/\.[^.]+$/, "").replace(/[\u0000-\u001f]/g, "").trim();
  return (base || "Upload").slice(0, 200);
}

async function detect(file: string, name: string, declared: string): Promise<{ kind: AssetKind; mime: string; width: number | null; height: number | null; durationMs: number | null }> {
  const ext = path.extname(name).toLowerCase();
  if (SUBTITLE_EXT[ext]) {
    const head = (await fsp.readFile(file)).subarray(0, 4096).toString("utf8");
    if (ext === ".vtt" ? head.replace(/^﻿/, "").startsWith("WEBVTT") : /-->/.test(head)) {
      return { kind: "subtitle", mime: SUBTITLE_EXT[ext]!, width: null, height: null, durationMs: null };
    }
    throw new HttpError(415, "This subtitle file is not valid WebVTT / SRT", "unsupported_media");
  }
  const probe = await probeFile(file).catch(() => null);
  if (!probe || probe.kind === "unknown") {
    // ffprobe misses some still formats sharp can read (e.g. AVIF/HEIF builds).
    const meta = await sharp(file).metadata().catch(() => null);
    if (meta?.format && ["png", "jpeg", "webp", "gif", "avif", "heif", "tiff"].includes(meta.format)) {
      const mime = meta.format === "jpeg" ? "image/jpeg" : meta.format === "heif" ? "image/heif" : `image/${meta.format}`;
      return { kind: "image", mime, width: meta.autoOrient?.width ?? meta.width ?? null, height: meta.autoOrient?.height ?? meta.height ?? null, durationMs: null };
    }
    throw new HttpError(415, "Unsupported file: upload an image, video, audio or subtitle file", "unsupported_media");
  }
  if (probe.codec === "gif") {
    // Animated GIFs probe as video; keep them as images browsers can display.
    return { kind: "image", mime: "image/gif", width: probe.width, height: probe.height, durationMs: null };
  }
  const kind = probe.kind;
  // Prefer the declared type when it agrees with what the file really is (e.g. quicktime).
  const mime = DECLARED_OK[kind].test(declared) ? (declared === "audio/mp3" ? "audio/mpeg" : declared) : ext === ".mov" && kind === "video" ? "video/quicktime" : probe.mime;
  if (kind === "image") {
    const meta = await sharp(file).metadata().catch(() => null);
    return { kind, mime, width: meta?.autoOrient?.width ?? probe.width, height: meta?.autoOrient?.height ?? probe.height, durationMs: null };
  }
  return { kind, mime, width: probe.width, height: probe.height, durationMs: probe.durationMs };
}

export async function createUploadAsset(userId: string, file: File, opts: { projectId?: string | null; title?: string | null } = {}): Promise<AssetRow> {
  if (file.size > maxUploadBytes()) {
    throw new HttpError(413, `File too large (max ${env.MAX_UPLOAD_MB} MB)`, "file_too_large");
  }
  if (file.size === 0) throw new HttpError(400, "The file is empty", "empty_file");
  if (opts.projectId) {
    const [p] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, opts.projectId), eq(projects.userId, userId)))
      .limit(1);
    if (!p) throw new HttpError(404, "Project not found", "project_not_found");
  }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "everreel-upload-"));
  const tmp = path.join(dir, `upload${path.extname(file.name || "").toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 8)}`);
  try {
    await pipeline(Readable.fromWeb(file.stream() as unknown as WebReadableStream<Uint8Array>), fs.createWriteStream(tmp));
    const info = await detect(tmp, file.name || "upload", (file.type || "").toLowerCase());
    return await createAssetFromFile(tmp, {
      userId,
      kind: info.kind,
      mime: info.mime,
      source: "upload",
      title: opts.title?.trim() ? opts.title.trim().slice(0, 200) : cleanTitle(file.name || "Upload"),
      projectId: opts.projectId ?? null,
      width: info.width,
      height: info.height,
      durationMs: info.durationMs,
      metadata: { originalName: file.name || null, declaredType: file.type || null, sizeBytes: file.size },
      processNow: info.kind === "image",
    });
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}
