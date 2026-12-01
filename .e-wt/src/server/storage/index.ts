import "server-only";
import { env } from "@/server/env";
import { LocalStorage } from "./local";
import { S3Storage } from "./s3";
import type { StorageDriver } from "./types";

export type { StorageDriver, PutOptions, StorageStat } from "./types";

const g = globalThis as unknown as { __everreelStorage?: StorageDriver };

export function storage(): StorageDriver {
  if (!g.__everreelStorage) {
    g.__everreelStorage = env.STORAGE_DRIVER === "s3" ? new S3Storage() : new LocalStorage();
  }
  return g.__everreelStorage;
}

/** Conventional storage key builders. Keep all key layouts here. */
export const keys = {
  upload: (userId: string, assetId: string, ext: string) => `u/${userId}/uploads/${assetId}.${ext}`,
  generationOutput: (userId: string, generationId: string, index: number, ext: string) =>
    `u/${userId}/gen/${generationId}/${index}.${ext}`,
  derived: (userId: string, assetId: string, name: string) => `u/${userId}/derived/${assetId}/${name}`,
  thumbnail: (assetKey: string) => `${assetKey}.thumb.webp`,
  poster: (assetKey: string) => `${assetKey}.poster.jpg`,
  production: (userId: string, productionId: string, name: string) =>
    `u/${userId}/prod/${productionId}/${name}`,
  render: (userId: string, renderId: string, ext: string) => `u/${userId}/renders/${renderId}.${ext}`,
  stream: (productionId: string, name: string) => `streams/${productionId}/${name}`,
  preset: (presetId: string, ext: string) => `system/presets/${presetId}.${ext}`,
  temp: (name: string) => `tmp/${name}`,
};

export function extFromMime(mime: string): string {
  const map: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/ogg": "ogg",
    "audio/aac": "aac",
    "audio/mp4": "m4a",
    "audio/flac": "flac",
    "text/vtt": "vtt",
    "application/x-subrip": "srt",
    "application/json": "json",
    "application/vnd.apple.mpegurl": "m3u8",
    "video/mp2t": "ts",
  };
  return map[mime] ?? "bin";
}

export function mimeFromExt(ext: string): string {
  const e = ext.toLowerCase().replace(/^\./, "");
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    avif: "image/avif",
    mp4: "video/mp4",
    m4v: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    ogg: "audio/ogg",
    aac: "audio/aac",
    m4a: "audio/mp4",
    flac: "audio/flac",
    vtt: "text/vtt",
    srt: "application/x-subrip",
    json: "application/json",
    m3u8: "application/vnd.apple.mpegurl",
    ts: "video/mp2t",
  };
  return map[e] ?? "application/octet-stream";
}
