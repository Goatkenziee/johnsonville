import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { characters, generations } from "@/server/db/schema";
import { defineJob } from "@/server/jobs/registry";
import { notifySafe } from "@/server/notifications";
import { CHARACTER_SHEET_JOB } from "./index";

/**
 * `character.sheet`: waits (re-entrantly, without holding a worker slot) for a character
 * sheet generation to finish, then stores its first output as the character's sheet.
 * Registered by importing this module (see src/server/jobs/handlers/maintenance.ts).
 */
interface SheetPayload {
  characterId: string;
  generationId: string;
}

/** Give up watching after this long (the generation itself has its own timeouts). */
const MAX_WAIT_MS = 3 * 60 * 60_000;

export const characterSheetJob = defineJob<SheetPayload>({
  type: CHARACTER_SHEET_JOB,
  timeoutMs: 60_000,
  handler: async ({ payload, state, job }) => {
    const [gen] = await db
      .select({ status: generations.status, outputAssetIds: generations.outputAssetIds, error: generations.error, userId: generations.userId })
      .from(generations)
      .where(eq(generations.id, payload.generationId))
      .limit(1);
    if (!gen) return { status: "done", result: { outcome: "generation_missing" } };

    if (gen.status === "queued" || gen.status === "running") {
      if (Date.now() - job.createdAt.getTime() > MAX_WAIT_MS) {
        return { status: "fail", error: "Timed out waiting for the character sheet generation", retryable: false };
      }
      const polls = Number(state.polls ?? 0) + 1;
      return { status: "wait", delayMs: Math.min(15_000, 2_000 + polls * 1_000), state: { polls } };
    }

    const [character] = await db
      .select({ id: characters.id, name: characters.name, userId: characters.userId })
      .from(characters)
      .where(eq(characters.id, payload.characterId))
      .limit(1);
    if (!character) return { status: "done", result: { outcome: "character_deleted" } };

    const sheetId = gen.outputAssetIds[0];
    if (gen.status === "succeeded" && sheetId) {
      await db
        .update(characters)
        .set({ sheetAssetId: sheetId, updatedAt: new Date() })
        .where(and(eq(characters.id, character.id), eq(characters.userId, gen.userId)));
      await notifySafe(character.userId, {
        type: "character.sheet_ready",
        title: `${character.name}'s character sheet is ready`,
        href: `/app/characters?id=${encodeURIComponent(character.id)}`,
      });
      return { status: "done", result: { outcome: "stored", assetId: sheetId } };
    }

    await notifySafe(character.userId, {
      type: "character.sheet_failed",
      title: `Couldn't create ${character.name}'s character sheet`,
      body: gen.error ?? (gen.status === "canceled" ? "The generation was canceled." : "The generation produced no image."),
      href: `/app/characters?id=${encodeURIComponent(character.id)}`,
    });
    return { status: "done", result: { outcome: gen.status } };
  },
});
