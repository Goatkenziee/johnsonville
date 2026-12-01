import "server-only";
import type { AssetRow } from "@/server/db/schema";

/** A user may edit/render with an asset they own, a public asset, or a system asset. */
export function canUseAsset(asset: Pick<AssetRow, "userId" | "isPublic">, userId: string): boolean {
  return asset.userId === userId || asset.isPublic || asset.userId === null;
}

/** Errors caused by the timeline / its inputs (retrying won't help). */
export class RenderInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RenderInputError";
  }
}
