import "server-only";
/**
 * Asset creation / lookup / URLs. Every stored file the app knows about is an `assets`
 * row; storage keys come from `keys` in src/server/storage. Creating an asset enqueues
 * `asset.process` (probe + thumbnail/poster) unless `processNow` runs it inline.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { assets, type AssetRow, type AssetSource } from "@/server/db/schema";
import { extFromMime, keys, storage } from "@/server/storage";
import { enqueue } from "@/server/jobs/queue";
import { publish } from "@/server/events/bus";
import { newId } from "@/lib/ids";
import type { AssetDTO, AssetKind } from "@/lib/types/generation";
import { paginateByCreatedAt } from "./pagination";

export { paginateByCreatedAt } from "./pagination";

export interface NewAssetMeta {
  userId: string | null;
  kind: AssetKind;
  mime: string;
  source: AssetSource;
  title?: string | null;
  projectId?: string | null;
  generationId?: string | null;
  productionId?: string | null;
  isPublic?: boolean;
  metadata?: Record<string, unknown>;
  /** Pre-known media facts (skips a probe round-trip when set). */
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  /** Explicit storage key; defaults to a derived/upload key. */
  storageKey?: string;
  /** Run probe + thumbnails synchronously (default: false = enqueue asset.process). */
  processNow?: boolean;
}

function defaultKey(id: string, meta: NewAssetMeta): string {
  const ext = extFromMime(meta.mime);
  const owner = meta.userId ?? "system";
  if (meta.source === "upload") return keys.upload(owner, id, ext);
  return keys.derived(owner, id, `${id}.${ext}`);
}

async function insertAndProcess(id: string, key: string, sizeBytes: number, meta: NewAssetMeta): Promise<AssetRow> {
  const [row] = await db
    .insert(assets)
    .values({
      id,
      userId: meta.userId,
      projectId: meta.projectId ?? null,
      kind: meta.kind,
      mime: meta.mime,
      storageKey: key,
      sizeBytes,
      width: meta.width ?? null,
      height: meta.height ?? null,
      durationMs: meta.durationMs ?? null,
      source: meta.source,
      generationId: meta.generationId ?? null,
      productionId: meta.productionId ?? null,
      title: meta.title ?? null,
      isPublic: meta.isPublic ?? false,
      metadata: meta.metadata ?? {},
    })
    .returning();
  if (meta.processNow) {
    const { processAsset } = await import("@/server/media");
    await processAsset(id).catch((err) => console.error(`[assets] process ${id} failed`, err));
    const [fresh] = await db.select().from(assets).where(eq(assets.id, id)).limit(1);
    if (meta.userId) publish({ type: "asset.created", userId: meta.userId, id });
    return fresh ?? row!;
  }
  await enqueue("asset.process", { assetId: id }, { userId: meta.userId, refType: "asset", refId: id, maxAttempts: 2 });
  if (meta.userId) publish({ type: "asset.created", userId: meta.userId, id });
  return row!;
}

export async function createAssetFromFile(localPath: string, meta: NewAssetMeta): Promise<AssetRow> {
  const id = newId("ast");
  const key = meta.storageKey ?? defaultKey(id, meta);
  const st = await fs.stat(localPath);
  await storage().putFile(key, localPath, { contentType: meta.mime });
  return insertAndProcess(id, key, st.size, meta);
}

export async function createAssetFromBuffer(data: Buffer, meta: NewAssetMeta): Promise<AssetRow> {
  const id = newId("ast");
  const key = meta.storageKey ?? defaultKey(id, meta);
  await storage().put(key, data, { contentType: meta.mime });
  return insertAndProcess(id, key, data.length, meta);
}

/** Download a remote URL (provider output) into storage. Retries transient failures. */
export async function createAssetFromUrl(url: string, meta: NewAssetMeta): Promise<AssetRow> {
  if (url.startsWith("data:")) {
    const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
    if (!m) throw new Error("Malformed data URI");
    const buf = m[2] ? Buffer.from(m[3]!, "base64") : Buffer.from(decodeURIComponent(m[3]!), "utf8");
    return createAssetFromBuffer(buf, { ...meta, mime: meta.mime || m[1] || "application/octet-stream" });
  }
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok || !res.body) {
        const retryable = res.status >= 500 || res.status === 429;
        lastErr = new Error(`Download failed (${res.status}) for ${url}`);
        if (!retryable) break;
      } else {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "everreel-dl-"));
        const file = path.join(tmpDir, "download");
        try {
          const buf = Buffer.from(await res.arrayBuffer());
          await fs.writeFile(file, buf);
          const headerMime = res.headers.get("content-type")?.split(";")[0]?.trim();
          const mime =
            meta.mime && meta.mime !== "application/octet-stream"
              ? meta.mime
              : headerMime || "application/octet-stream";
          return await createAssetFromFile(file, { ...meta, mime });
        } finally {
          await fs.rm(tmpDir, { recursive: true, force: true });
        }
      }
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function getAsset(id: string): Promise<AssetRow | null> {
  const [row] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.id, id), isNull(assets.deletedAt)))
    .limit(1);
  return row ?? null;
}

export async function getAssets(ids: string[]): Promise<AssetRow[]> {
  if (!ids.length) return [];
  const rows = await db
    .select()
    .from(assets)
    .where(and(inArray(assets.id, ids), isNull(assets.deletedAt)));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is AssetRow => !!r);
}

/** Signed URL for an asset (browsers and external providers). */
export async function assetUrl(asset: AssetRow, expiresInSec = 7 * 24 * 3600): Promise<string> {
  return storage().signedUrl(asset.storageKey, expiresInSec);
}

/** DTO with signed URLs for browsers (thumbnail/poster URLs when available). */
export async function toAssetDTO(asset: AssetRow): Promise<AssetDTO> {
  const s = storage();
  const [url, thumbnailUrl, posterUrl] = await Promise.all([
    s.signedUrl(asset.storageKey),
    asset.thumbnailKey ? s.signedUrl(asset.thumbnailKey) : Promise.resolve(null),
    asset.posterKey ? s.signedUrl(asset.posterKey) : Promise.resolve(null),
  ]);
  return {
    id: asset.id,
    kind: asset.kind,
    mime: asset.mime,
    url,
    thumbnailUrl,
    posterUrl,
    width: asset.width,
    height: asset.height,
    durationMs: asset.durationMs,
    sizeBytes: asset.sizeBytes,
    title: asset.title,
    source: asset.source,
    createdAt: asset.createdAt.toISOString(),
  };
}

export async function toAssetDTOs(rows: AssetRow[]): Promise<AssetDTO[]> {
  return Promise.all(rows.map(toAssetDTO));
}

export interface ListAssetsQuery {
  kind?: AssetKind;
  source?: AssetSource;
  projectId?: string;
  generationId?: string;
  limit?: number;
  cursor?: Date | null;
}

/** The user's (non-deleted) assets, newest first, cursor-paginated by createdAt. */
export async function listAssets(userId: string, q: ListAssetsQuery = {}): Promise<{ items: AssetDTO[]; nextCursor: string | null }> {
  const page = await paginateByCreatedAt(q.limit ?? 30, q.cursor ?? null, (range) => {
    const where = and(
      eq(assets.userId, userId),
      isNull(assets.deletedAt),
      q.kind ? eq(assets.kind, q.kind) : undefined,
      q.source ? eq(assets.source, q.source) : undefined,
      q.projectId ? eq(assets.projectId, q.projectId) : undefined,
      q.generationId ? eq(assets.generationId, q.generationId) : undefined,
      range.before ? lt(assets.createdAt, range.before) : undefined,
      range.from ? gte(assets.createdAt, range.from) : undefined,
    );
    const query = db.select().from(assets).where(where).orderBy(desc(assets.createdAt), desc(assets.id));
    return range.limit === null ? query : query.limit(range.limit);
  });
  return { items: await toAssetDTOs(page.items), nextCursor: page.nextCursor };
}

/** Local file for ffmpeg/sharp (temp copy on S3). Always call cleanup(). */
export async function assetLocalFile(asset: AssetRow): Promise<{ path: string; cleanup: () => Promise<void> }> {
  return storage().toLocalFile(asset.storageKey);
}

/** Soft-delete + remove blobs. Checks ownership when userId is given. */
export async function deleteAsset(id: string, userId?: string): Promise<void> {
  const asset = await getAsset(id);
  if (!asset) return;
  if (userId && asset.userId !== userId) throw new Error("Not allowed to delete this asset");
  await db.update(assets).set({ deletedAt: sql`now()` }).where(eq(assets.id, id));
  const s = storage();
  await Promise.all(
    [asset.storageKey, asset.thumbnailKey, asset.posterKey]
      .filter((k): k is string => !!k)
      .map((k) => s.delete(k).catch(() => {})),
  );
}
