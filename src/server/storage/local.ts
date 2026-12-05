import "server-only";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { env } from "@/server/env";
import { sign } from "@/server/security/crypto";
import type { PutOptions, StorageDriver, StorageStat } from "./types";

const META_SUFFIX = ".meta.json";

export function encodeKey(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

/** Stable expiry: round up to the next window so URLs stay cacheable. */
export function stableExpiry(expiresInSec: number): number {
  const now = Math.floor(Date.now() / 1000);
  const window = Math.max(3600, Math.floor(expiresInSec / 2));
  return Math.ceil((now + expiresInSec) / window) * window;
}

export function fileUrlSignature(key: string, exp: number): string {
  return sign(`file:${key}:${exp}`);
}

/** A signed URL served by this app's /api/files route (local storage, or S3 with S3_SERVE_VIA_APP). */
export function appSignedFileUrl(key: string, expiresInSec = 7 * 24 * 3600): string {
  const exp = stableExpiry(expiresInSec);
  return `${env.APP_URL.replace(/\/$/, "")}/api/files/${encodeKey(key)}?exp=${exp}&sig=${fileUrlSignature(key, exp)}`;
}

export class LocalStorage implements StorageDriver {
  readonly name = "local" as const;
  private root: string;

  constructor(root = path.resolve(env.DATA_DIR, "storage")) {
    this.root = root;
    fs.mkdirSync(this.root, { recursive: true });
  }

  private resolve(key: string): string {
    const normalized = path.posix.normalize(key).replace(/^\/+/, "");
    if (normalized.startsWith("..")) throw new Error(`Invalid storage key: ${key}`);
    const full = path.resolve(this.root, normalized);
    if (!full.startsWith(this.root)) throw new Error(`Invalid storage key: ${key}`);
    return full;
  }

  async put(key: string, body: Buffer | Uint8Array | Readable, opts: PutOptions): Promise<void> {
    const file = this.resolve(key);
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    if (body instanceof Readable) {
      await pipeline(body, fs.createWriteStream(tmp));
    } else {
      await fsp.writeFile(tmp, body);
    }
    await fsp.rename(tmp, file);
    await fsp.writeFile(file + META_SUFFIX, JSON.stringify({ contentType: opts.contentType }));
  }

  async putFile(key: string, localPath: string, opts: PutOptions): Promise<void> {
    const file = this.resolve(key);
    if (path.resolve(localPath) === file) {
      await fsp.writeFile(file + META_SUFFIX, JSON.stringify({ contentType: opts.contentType }));
      return;
    }
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.copyFile(localPath, file);
    await fsp.writeFile(file + META_SUFFIX, JSON.stringify({ contentType: opts.contentType }));
  }

  async get(key: string, range?: { start: number; end?: number }): Promise<Readable> {
    const file = this.resolve(key);
    return fs.createReadStream(file, range ? { start: range.start, end: range.end } : undefined);
  }

  async getBuffer(key: string): Promise<Buffer> {
    return fsp.readFile(this.resolve(key));
  }

  async stat(key: string): Promise<StorageStat | null> {
    const file = this.resolve(key);
    try {
      const st = await fsp.stat(file);
      let contentType: string | undefined;
      try {
        contentType = JSON.parse(await fsp.readFile(file + META_SUFFIX, "utf8")).contentType;
      } catch {
        /* no metadata */
      }
      return { size: st.size, contentType };
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    const file = this.resolve(key);
    await fsp.rm(file, { force: true });
    await fsp.rm(file + META_SUFFIX, { force: true });
  }

  async deletePrefix(prefix: string): Promise<void> {
    const dir = this.resolve(prefix);
    await fsp.rm(dir, { recursive: true, force: true });
  }

  publicUrl(): string | null {
    return null;
  }

  async signedUrl(key: string, expiresInSec = 7 * 24 * 3600): Promise<string> {
    return appSignedFileUrl(key, expiresInSec);
  }

  async toLocalFile(key: string): Promise<{ path: string; cleanup: () => Promise<void> }> {
    return { path: this.resolve(key), cleanup: async () => {} };
  }

  /** Absolute path (local driver only) — used by the files route for efficient serving. */
  absolutePath(key: string): string {
    return this.resolve(key);
  }
}
