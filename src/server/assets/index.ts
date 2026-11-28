import "server-only";
/**
 * CONTRACT (owner: WP1 core-generation). Asset creation / lookup / URLs.
 * Every stored file the app knows about is an `assets` row; storage keys come from
 * `keys` in src/server/storage. Creating an asset enqueues `asset.process`
 * (probe + thumbnail/poster) unless `process: false`.
 */
import type { AssetRow, AssetSource } from "@/server/db/schema";
import type { AssetDTO, AssetKind } from "@/lib/types/generation";
import { notImplemented } from "@/server/notimpl";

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

export async function createAssetFromFile(_localPath: string, _meta: NewAssetMeta): Promise<AssetRow> {
  return notImplemented("createAssetFromFile");
}
export async function createAssetFromBuffer(_data: Buffer, _meta: NewAssetMeta): Promise<AssetRow> {
  return notImplemented("createAssetFromBuffer");
}
/** Download a remote URL (provider output) into storage. Retries transient failures. */
export async function createAssetFromUrl(_url: string, _meta: NewAssetMeta): Promise<AssetRow> {
  return notImplemented("createAssetFromUrl");
}
export async function getAsset(_id: string): Promise<AssetRow | null> {
  return notImplemented("getAsset");
}
export async function getAssets(_ids: string[]): Promise<AssetRow[]> {
  return notImplemented("getAssets");
}
/** DTO with signed URLs for browsers (thumbnail/poster URLs when available). */
export async function toAssetDTO(_asset: AssetRow): Promise<AssetDTO> {
  return notImplemented("toAssetDTO");
}
export async function toAssetDTOs(_assets: AssetRow[]): Promise<AssetDTO[]> {
  return notImplemented("toAssetDTOs");
}
/** Local file for ffmpeg/sharp (temp copy on S3). Always call cleanup(). */
export async function assetLocalFile(_asset: AssetRow): Promise<{ path: string; cleanup: () => Promise<void> }> {
  return notImplemented("assetLocalFile");
}
/** Signed URL for an asset (browsers and external providers). */
export async function assetUrl(_asset: AssetRow, _expiresInSec?: number): Promise<string> {
  return notImplemented("assetUrl");
}
/** Soft-delete + remove blobs. Checks ownership when userId is given. */
export async function deleteAsset(_id: string, _userId?: string): Promise<void> {
  return notImplemented("deleteAsset");
}
