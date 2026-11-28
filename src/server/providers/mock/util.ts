import "server-only";
/**
 * Small deterministic helpers shared by the offline mock provider: prompt hashing,
 * a seeded PRNG, output dimensions per aspect ratio / resolution and temp dirs.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { env } from "@/server/env";
import type { AspectRatio, Resolution } from "@/lib/types/generation";

/** FNV-1a 32-bit hash (stable across runs / machines). */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Seeded PRNG (mulberry32) with a few convenience helpers. */
export class Rng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0 || 0x9e3779b9;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.min(items.length - 1, Math.floor(this.next() * items.length))]!;
  }

  chance(p: number): boolean {
    return this.next() < p;
  }
}

/** Lower-cased word test against a keyword list (whole words or word prefixes). */
export function mentions(text: string, words: readonly string[]): boolean {
  const lower = ` ${text.toLowerCase()} `;
  return words.some((w) => new RegExp(`[^a-z0-9]${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(lower));
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

const ASPECT_VALUES: Record<AspectRatio, number> = {
  "21:9": 21 / 9,
  "16:9": 16 / 9,
  "3:2": 3 / 2,
  "4:3": 4 / 3,
  "5:4": 5 / 4,
  "1:1": 1,
  "4:5": 4 / 5,
  "3:4": 3 / 4,
  "2:3": 2 / 3,
  "9:16": 9 / 16,
};

export function aspectValue(aspect: AspectRatio): number {
  return ASPECT_VALUES[aspect] ?? 16 / 9;
}

/** Closest supported aspect ratio for arbitrary dimensions. */
export function nearestAspect(width: number, height: number): AspectRatio {
  const r = width / Math.max(1, height);
  let best: AspectRatio = "16:9";
  let bestDiff = Infinity;
  for (const [k, v] of Object.entries(ASPECT_VALUES) as Array<[AspectRatio, number]>) {
    const d = Math.abs(Math.log(r / v));
    if (d < bestDiff) {
      bestDiff = d;
      best = k;
    }
  }
  return best;
}

function roundTo(v: number, multiple: number): number {
  return Math.max(multiple, Math.round(v / multiple) * multiple);
}

/**
 * Image dimensions: "1k/2k/4k" set the long side (1024/2048/4096), "NNNp" the short side.
 * Rounded to multiples of 8.
 */
export function imageDims(aspect: AspectRatio, resolution: Resolution | undefined): { width: number; height: number } {
  const r = aspectValue(aspect);
  const res = resolution ?? "1k";
  const longSide: Partial<Record<Resolution, number>> = { "1k": 1024, "2k": 2048, "4k": 4096 };
  if (longSide[res]) {
    const l = longSide[res]!;
    return r >= 1
      ? { width: roundTo(l, 8), height: roundTo(l / r, 8) }
      : { width: roundTo(l * r, 8), height: roundTo(l, 8) };
  }
  const short = Number.parseInt(res, 10) || 1024;
  return r >= 1
    ? { width: roundTo(short * r, 8), height: roundTo(short, 8) }
    : { width: roundTo(short, 8), height: roundTo(short / r, 8) };
}

/** Video dimensions: the resolution names the short side ("720p" => 1280x720 at 16:9). Even sizes. */
export function videoDims(aspect: AspectRatio, resolution: Resolution | undefined): { width: number; height: number } {
  const r = aspectValue(aspect);
  const shortByRes: Record<Resolution, number> = {
    "480p": 480,
    "540p": 540,
    "720p": 720,
    "1080p": 1080,
    "1440p": 1440,
    "2160p": 2160,
    "1k": 1080,
    "2k": 1440,
    "4k": 2160,
  };
  const short = shortByRes[resolution ?? "720p"] ?? 720;
  return r >= 1
    ? { width: roundTo(short * r, 2), height: roundTo(short, 2) }
    : { width: roundTo(short, 2), height: roundTo(short / r, 2) };
}

/** Fit (w,h) inside maxLong on the long side, keeping even dimensions. */
export function fitEven(width: number, height: number, maxLong: number): { width: number; height: number } {
  const scale = Math.min(1, maxLong / Math.max(width, height));
  return { width: roundTo(width * scale, 2), height: roundTo(height * scale, 2) };
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // Strip control characters that are invalid in XML 1.0.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

export function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Greedy word wrap by an approximate character budget per line; ellipsizes overflow. */
export function wrapText(text: string, charsPerLine: number, maxLines: number): string[] {
  const budget = Math.max(4, charsPerLine);
  const words = text
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((w) => (w.length > budget ? truncate(w, budget) : w));
  const lines: string[] = [];
  let line = "";
  let overflow = false;
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length <= budget) {
      line = candidate;
      continue;
    }
    lines.push(line);
    if (lines.length === maxLines) {
      overflow = true;
      line = "";
      break;
    }
    line = word;
  }
  if (line) {
    if (lines.length < maxLines) lines.push(line);
    else overflow = true;
  }
  if (overflow && lines.length) {
    const last = lines[lines.length - 1]!;
    lines[lines.length - 1] = last.length < budget ? `${last}…` : `${last.slice(0, budget - 1).trimEnd()}…`;
  }
  return lines;
}

/** Root for mock render scratch files (same volume as local storage => cheap copies). */
export function mockTempRoot(): string {
  return path.resolve(env.DATA_DIR, "tmp", "mock");
}

let lastSweep = 0;

/** Best-effort removal of mock scratch dirs older than `maxAgeMs` (throttled). */
export async function sweepMockTemp(maxAgeMs = 2 * 3600_000): Promise<void> {
  const now = Date.now();
  if (now - lastSweep < 10 * 60_000) return;
  lastSweep = now;
  const root = mockTempRoot();
  let entries: string[];
  try {
    entries = await fs.readdir(root);
  } catch {
    return;
  }
  await Promise.all(
    entries.map(async (name) => {
      const dir = path.join(root, name);
      try {
        const st = await fs.stat(dir);
        if (now - st.mtimeMs > maxAgeMs) await fs.rm(dir, { recursive: true, force: true });
      } catch {
        /* raced with another sweeper */
      }
    }),
  );
}

export async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Smoothstep easing for camera moves. */
export function smooth(p: number): number {
  const x = clamp(p, 0, 1);
  return x * x * (3 - 2 * x);
}
