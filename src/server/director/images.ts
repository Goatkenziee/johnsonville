import "server-only";
/** Helpers turning stored assets / frames into compact JPEG parts for Claude vision. */
import fs from "node:fs/promises";
import sharp from "sharp";
import { assetLocalFile, getAsset } from "@/server/assets";
import type { ImagePart } from "@/server/llm";

/** Downscale to `maxSide` px and JPEG-encode (keeps vision token cost down). */
export async function toImagePart(data: Buffer, label?: string, maxSide = 768): Promise<ImagePart> {
  const out = await sharp(data).rotate().resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  return { data: out, mediaType: "image/jpeg", label };
}

/** An image asset as an ImagePart (null when missing / not an image / unreadable). */
export async function assetImagePart(assetId: string | null | undefined, label?: string, maxSide = 768): Promise<ImagePart | null> {
  if (!assetId) return null;
  const asset = await getAsset(assetId);
  if (!asset || asset.kind !== "image") return null;
  const local = await assetLocalFile(asset);
  try {
    return await toImagePart(await fs.readFile(local.path), label, maxSide);
  } catch (err) {
    console.warn(`[director] could not read image ${assetId}:`, err instanceof Error ? err.message : err);
    return null;
  } finally {
    await local.cleanup().catch(() => {});
  }
}

export async function assetImageParts(items: Array<{ assetId: string | null | undefined; label?: string }>, max = 8): Promise<ImagePart[]> {
  const out: ImagePart[] = [];
  for (const it of items) {
    if (out.length >= max) break;
    const part = await assetImagePart(it.assetId, it.label);
    if (part) out.push(part);
  }
  return out;
}
