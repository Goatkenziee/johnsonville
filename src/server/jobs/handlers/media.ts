import "server-only";
/** Job handlers: media. See ../handlers/index.ts. */
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { assets } from "@/server/db/schema";
import { publish } from "@/server/events/bus";
import { defineJob } from "@/server/jobs/registry";
import { processAsset } from "@/server/media";

/** asset.process: probe (ffprobe/sharp) + thumbnail (webp 512) + poster (video). */
defineJob<{ assetId: string }>({
  type: "asset.process",
  concurrency: 3,
  timeoutMs: 5 * 60_000,
  retryDelayMs: (attempt) => 2_000 * attempt,
  async handler(ctx) {
    const assetId = String(ctx.payload.assetId ?? "");
    if (!assetId) return { status: "fail", error: "Missing assetId", retryable: false };
    const [asset] = await db
      .select({ id: assets.id, userId: assets.userId, generationId: assets.generationId, deletedAt: assets.deletedAt })
      .from(assets)
      .where(eq(assets.id, assetId))
      .limit(1);
    if (!asset || asset.deletedAt) return { status: "done", result: { skipped: true } };
    await processAsset(assetId);
    if (asset.userId) {
      // Thumbnails / posters / dimensions changed: let open views refetch.
      if (asset.generationId) {
        publish({ type: "generation.updated", userId: asset.userId, id: asset.generationId, data: { assetId, processed: true } });
      }
      publish({ type: "asset.created", userId: asset.userId, id: assetId, data: { processed: true } });
    }
    return { status: "done", result: { assetId } };
  },
});
