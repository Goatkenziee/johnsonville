import "server-only";
/** Owner actions on finished / running generations: visibility, project, delete, likes. */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { assets, generations, likes, type GenerationRow } from "@/server/db/schema";
import { deleteAsset } from "@/server/assets";
import { publish } from "@/server/events/bus";
import { HttpError, notFound } from "@/server/http";
import { cancelGeneration, getGeneration } from "./index";
import { assertProjectOwner } from "./validate";

async function ownedGeneration(id: string, userId: string): Promise<GenerationRow> {
  const gen = await getGeneration(id);
  if (!gen || gen.userId !== userId) throw notFound("Generation");
  return gen;
}

/** PATCH {isPublic?, projectId?}. Visibility propagates to the output assets. */
export async function updateGeneration(id: string, userId: string, patch: { isPublic?: boolean; projectId?: string | null }): Promise<GenerationRow> {
  const gen = await ownedGeneration(id, userId);
  const set: Partial<typeof generations.$inferInsert> = {};
  if (patch.projectId !== undefined) {
    if (patch.projectId) await assertProjectOwner(userId, patch.projectId);
    set.projectId = patch.projectId;
  }
  // Public before completion is fine: outputs inherit the flag and Explore only lists finished work.
  if (patch.isPublic !== undefined) set.isPublic = patch.isPublic;
  if (!Object.keys(set).length) return gen;
  const [row] = await db.update(generations).set(set).where(eq(generations.id, id)).returning();
  const assetPatch: Partial<typeof assets.$inferInsert> = {};
  if (set.isPublic !== undefined) assetPatch.isPublic = set.isPublic;
  if (set.projectId !== undefined) assetPatch.projectId = set.projectId;
  if (gen.outputAssetIds.length && Object.keys(assetPatch).length) {
    await db.update(assets).set(assetPatch).where(and(inArray(assets.id, gen.outputAssetIds), eq(assets.userId, userId)));
  }
  publish({ type: "generation.updated", userId, id, data: { status: row!.status, isPublic: row!.isPublic, projectId: row!.projectId } });
  return row!;
}

/**
 * Delete a generation and its output files. Running ones are canceled (and refunded)
 * first. Generations owned by a Director production are kept: its episodes reference them.
 */
export async function deleteGeneration(id: string, userId: string): Promise<void> {
  const gen = await ownedGeneration(id, userId);
  if (gen.productionId) {
    throw new HttpError(409, "This generation belongs to a production; delete or edit the production instead", "in_production");
  }
  if (gen.status === "queued" || gen.status === "running") {
    await cancelGeneration(id, userId).catch((err: unknown) => {
      if (!(err instanceof HttpError && err.status === 409)) throw err;
    });
  }
  await Promise.all(gen.outputAssetIds.map((assetId) => deleteAsset(assetId, userId).catch(() => undefined)));
  await db.delete(generations).where(eq(generations.id, id));
  publish({ type: "generation.updated", userId, id, data: { deleted: true } });
}

/** Like / unlike a generation visible to the user. Idempotent. */
export async function setLike(id: string, userId: string, liked: boolean): Promise<{ liked: boolean; likesCount: number }> {
  const gen = await getGeneration(id);
  if (!gen || (gen.userId !== userId && !gen.isPublic)) throw notFound("Generation");
  const likesCount = await db.transaction(async (tx) => {
    if (liked) {
      const inserted = await tx.insert(likes).values({ userId, generationId: id }).onConflictDoNothing().returning({ userId: likes.userId });
      if (inserted.length) {
        const [row] = await tx
          .update(generations)
          .set({ likesCount: sql`${generations.likesCount} + 1` })
          .where(eq(generations.id, id))
          .returning({ likesCount: generations.likesCount });
        return row?.likesCount ?? gen.likesCount + 1;
      }
    } else {
      const removed = await tx
        .delete(likes)
        .where(and(eq(likes.userId, userId), eq(likes.generationId, id)))
        .returning({ userId: likes.userId });
      if (removed.length) {
        const [row] = await tx
          .update(generations)
          .set({ likesCount: sql`greatest(${generations.likesCount} - 1, 0)` })
          .where(eq(generations.id, id))
          .returning({ likesCount: generations.likesCount });
        return row?.likesCount ?? Math.max(0, gen.likesCount - 1);
      }
    }
    const [row] = await tx.select({ likesCount: generations.likesCount }).from(generations).where(eq(generations.id, id));
    return row?.likesCount ?? gen.likesCount;
  });
  if (gen.userId !== userId) publish({ type: "generation.updated", userId: gen.userId, id, data: { likesCount } });
  return { liked, likesCount };
}

/** Whether `userId` liked each of `ids` (UI hearts). */
export async function likedSet(userId: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db
    .select({ generationId: likes.generationId })
    .from(likes)
    .where(and(eq(likes.userId, userId), inArray(likes.generationId, ids)));
  return new Set(rows.map((r) => r.generationId));
}
