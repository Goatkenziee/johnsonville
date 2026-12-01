import "server-only";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { assets, characters, type CharacterRow } from "@/server/db/schema";
import { getAssets, toAssetDTO } from "@/server/assets";
import { createGeneration, toGenerationDTO } from "@/server/generation";
import { badRequest, notFound } from "@/server/http";
import { enqueue } from "@/server/jobs/queue";
import { selectRoute } from "@/server/providers/registry";
import { getModel, modelsForKind, type ModelDef } from "@/lib/models";
import { newId } from "@/lib/ids";
import type { CharacterDTO, GenerationDTO } from "@/lib/api/types";
import type { TaskKind } from "@/lib/types/generation";

/**
 * Reusable cast members: a canonical description, reference photos, an optional voice and
 * a generated turnaround sheet. The Director links them into productions; the studio uses
 * their references for consistent characters.
 */

export const CHARACTER_SHEET_JOB = "character.sheet";
const MAX_REFERENCES = 8;
const MAX_CHARACTERS_PER_USER = 500;

const voiceSchema = z
  .object({
    provider: z.enum(["elevenlabs", "mock"]),
    voiceId: z.string().min(1).max(200),
    name: z.string().max(200).optional(),
  })
  .nullable();

export const createCharacterSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(4000).default(""),
  referenceAssetIds: z.array(z.string().min(1)).max(MAX_REFERENCES).default([]),
  voice: voiceSchema.optional(),
  traits: z.record(z.string().max(60), z.string().max(500)).optional(),
});

export const updateCharacterSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(4000).optional(),
    referenceAssetIds: z.array(z.string().min(1)).max(MAX_REFERENCES).optional(),
    voice: voiceSchema.optional(),
    traits: z.record(z.string().max(60), z.string().max(500)).optional(),
    /** Pick a different sheet (any owned image asset) or clear it. */
    sheetAssetId: z.string().min(1).nullable().optional(),
  })
  .strict();

export const sheetRequestSchema = z.object({ modelId: z.string().min(1).optional() });

export async function toCharacterDTO(row: CharacterRow): Promise<CharacterDTO> {
  const [refs, sheet] = await Promise.all([
    getAssets(row.referenceAssetIds),
    row.sheetAssetId ? getAssets([row.sheetAssetId]) : Promise.resolve([]),
  ]);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    references: await Promise.all(refs.map(toAssetDTO)),
    sheet: sheet[0] ? await toAssetDTO(sheet[0]) : null,
    voice: row.voice ?? null,
    traits: row.traits,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getCharacterRow(userId: string, id: string): Promise<CharacterRow> {
  const [row] = await db.select().from(characters).where(and(eq(characters.id, id), eq(characters.userId, userId))).limit(1);
  if (!row) throw notFound("Character");
  return row;
}

/** Reference images must be live image assets the user owns (or public ones). */
async function assertImageAssets(userId: string, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const rows = await db
    .select({ id: assets.id, kind: assets.kind })
    .from(assets)
    .where(
      and(
        inArray(assets.id, unique),
        isNull(assets.deletedAt),
        or(eq(assets.userId, userId), eq(assets.isPublic, true)),
      ),
    );
  const found = new Map(rows.map((r) => [r.id, r.kind]));
  for (const id of unique) {
    if (!found.has(id)) throw badRequest(`Reference asset ${id} not found`);
    if (found.get(id) !== "image") throw badRequest(`Reference asset ${id} is not an image`);
  }
  return unique;
}

export async function listCharacters(userId: string): Promise<CharacterDTO[]> {
  const rows = await db.select().from(characters).where(eq(characters.userId, userId)).orderBy(desc(characters.updatedAt));
  return Promise.all(rows.map(toCharacterDTO));
}

export async function getCharacter(userId: string, id: string): Promise<CharacterDTO> {
  return toCharacterDTO(await getCharacterRow(userId, id));
}

export async function createCharacter(userId: string, input: z.input<typeof createCharacterSchema>): Promise<CharacterDTO> {
  const data = createCharacterSchema.parse(input);
  const [{ n }] = (await db
    .select({ n: sql<number>`count(*)::int` })
    .from(characters)
    .where(eq(characters.userId, userId))) as [{ n: number }];
  if (Number(n) >= MAX_CHARACTERS_PER_USER) throw badRequest(`You can have at most ${MAX_CHARACTERS_PER_USER} characters`);
  const refs = await assertImageAssets(userId, data.referenceAssetIds);
  const [row] = await db
    .insert(characters)
    .values({
      id: newId("chr"),
      userId,
      name: data.name,
      description: data.description,
      referenceAssetIds: refs,
      voice: data.voice ?? null,
      traits: data.traits ?? {},
    })
    .returning();
  return toCharacterDTO(row!);
}

export async function updateCharacter(userId: string, id: string, input: z.input<typeof updateCharacterSchema>): Promise<CharacterDTO> {
  const patch = updateCharacterSchema.parse(input);
  await getCharacterRow(userId, id);
  const refs = patch.referenceAssetIds ? await assertImageAssets(userId, patch.referenceAssetIds) : undefined;
  if (patch.sheetAssetId) await assertImageAssets(userId, [patch.sheetAssetId]);
  const [row] = await db
    .update(characters)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(refs ? { referenceAssetIds: refs } : {}),
      ...(patch.voice !== undefined ? { voice: patch.voice } : {}),
      ...(patch.traits !== undefined ? { traits: patch.traits } : {}),
      ...(patch.sheetAssetId !== undefined ? { sheetAssetId: patch.sheetAssetId } : {}),
      updatedAt: sql`now()`,
    })
    .where(and(eq(characters.id, id), eq(characters.userId, userId)))
    .returning();
  return toCharacterDTO(row!);
}

export async function deleteCharacter(userId: string, id: string): Promise<void> {
  await getCharacterRow(userId, id);
  await db.delete(characters).where(and(eq(characters.id, id), eq(characters.userId, userId)));
}

export function characterSheetPrompt(c: Pick<CharacterRow, "name" | "description">, hasReferences: boolean): string {
  return [
    `Character turnaround reference sheet of ${c.name}: three views side by side — front view, three-quarter view, profile view — full body, neutral standing pose, neutral expression`,
    c.description.trim() || null,
    hasReferences ? "Keep the exact identity, face, hair and outfit of the person in the reference images" : null,
    "Plain light-grey seamless studio backdrop, even soft studio lighting, no props, no text, no labels, no watermark",
  ]
    .filter(Boolean)
    .join(". ");
}

/** Best image model for a sheet: a configured (non-mock) route first, then consistency/character strengths, then quality. */
async function pickSheetModel(userId: string, kind: TaskKind): Promise<ModelDef> {
  const candidates = modelsForKind(kind).filter((m) => m.modality === "image");
  if (!candidates.length) throw badRequest(`No image model supports ${kind}`);
  const scored = await Promise.all(
    candidates.map(async (m) => {
      const route = await selectRoute(userId, m, kind).catch(() => null);
      const s = m.strengths ?? [];
      const score =
        (route ? (route.billing === "mock" ? 1 : 10) : 0) +
        (s.includes("consistency") ? 3 : 0) +
        (s.includes("character") ? 2 : 0) +
        m.quality;
      return { m, score };
    }),
  );
  scored.sort((a, b) => b.score - a.score);
  return scored[0]!.m;
}

/**
 * Generate a turnaround sheet: image-edit with the reference photos (text-to-image when
 * there are none). A `character.sheet` job watches the generation and stores the result
 * as `sheetAssetId` when it succeeds.
 */
export async function generateCharacterSheet(userId: string, id: string, opts: { modelId?: string } = {}): Promise<GenerationDTO> {
  const c = await getCharacterRow(userId, id);
  const refs = (await getAssets(c.referenceAssetIds)).filter((a) => a.kind === "image");
  const kind: TaskKind = refs.length ? "image-edit" : "text-to-image";
  let model: ModelDef;
  if (opts.modelId) {
    const m = getModel(opts.modelId);
    if (!m) throw badRequest(`Unknown model "${opts.modelId}"`);
    if (!m.kinds.includes(kind)) throw badRequest(`${m.name} does not support ${kind === "image-edit" ? "editing with reference images" : "text-to-image"}`);
    model = m;
  } else {
    model = await pickSheetModel(userId, kind);
  }
  const maxRefs = Math.max(1, model.capabilities.maxReferenceImages ?? 4);
  const gen = await createGeneration(userId, {
    kind,
    modelId: model.id,
    params: {
      prompt: characterSheetPrompt(c, refs.length > 0),
      aspectRatio: model.capabilities.aspectRatios?.includes("16:9") ? "16:9" : undefined,
      numOutputs: 1,
    },
    inputs: refs.slice(0, maxRefs).map((a) => ({ role: "reference" as const, assetId: a.id })),
    appSlug: "character-sheet",
  });
  await enqueue(
    CHARACTER_SHEET_JOB,
    { characterId: c.id, generationId: gen.id },
    { userId, refType: "character", refId: c.id, dedupeKey: `character-sheet:${gen.id}`, delayMs: 1_000, maxAttempts: 5 },
  );
  return toGenerationDTO(gen);
}
