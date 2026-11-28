import type { Readable } from "node:stream";

export interface PutOptions {
  contentType: string;
  cacheControl?: string;
}

export interface StorageStat {
  size: number;
  contentType?: string;
}

/**
 * Blob storage abstraction. Keys are POSIX-style relative paths, e.g.
 * "u/<userId>/gen/<generationId>/0.mp4" or "streams/<productionId>/seg_00012.ts".
 */
export interface StorageDriver {
  readonly name: "local" | "s3";
  put(key: string, body: Buffer | Uint8Array | Readable, opts: PutOptions): Promise<void>;
  putFile(key: string, localPath: string, opts: PutOptions): Promise<void>;
  /** Stream the object, optionally a byte range (inclusive end). */
  get(key: string, range?: { start: number; end?: number }): Promise<Readable>;
  getBuffer(key: string): Promise<Buffer>;
  stat(key: string): Promise<StorageStat | null>;
  delete(key: string): Promise<void>;
  /** Delete every key under a prefix (used when deleting productions). */
  deletePrefix(prefix: string): Promise<void>;
  /** Direct public URL when the bucket / CDN is public, otherwise null. */
  publicUrl(key: string): string | null;
  /** Time-limited URL fetchable by anyone holding it (browsers, providers, ffmpeg). */
  signedUrl(key: string, expiresInSec?: number): Promise<string>;
  /**
   * Materialize the object as a local file (for ffmpeg/sharp). Local driver returns the
   * real path (cleanup is a no-op); S3 downloads to a temp file.
   */
  toLocalFile(key: string): Promise<{ path: string; cleanup: () => Promise<void> }>;
}
