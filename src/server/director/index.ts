import "server-only";
/**
 * CONTRACT (owner: WP4 director). Autonomous productions (one-shot / series / infinite).
 *
 * The pipeline itself runs in jobs (src/server/jobs/handlers/director.ts -> ./tick.ts,
 * ./preprod.ts, ./shot.ts, ./post.ts); this module is the service API used by the REST
 * routes, the MCP server and the UI: create, inspect, steer and control productions.
 */
import { z } from "zod";
import { and, desc, eq, gte, inArray, lt, or } from "drizzle-orm";
import { db } from "@/server/db";
import { assets, characters, generations, productions, type ProductionRow, type productionMessages } from "@/server/db/schema";
import { paginateByCreatedAt } from "@/server/assets";
import { cancelGeneration } from "@/server/generation";
import { HttpError, badRequest, notFound } from "@/server/http";
import { cancelJobsByRef, enqueue } from "@/server/jobs";
import { deleteStream, endStream } from "@/server/editor";
import { applyFormatToSettings, incrementFormatUses, requireFormat } from "@/server/formats";
import { getModel } from "@/lib/models";
import { applyStyleToSettings, getStyle } from "@/lib/director/styles";
import { newId } from "@/lib/ids";
import { makeSlug, slugForRename } from "./slug";
import {
  createProductionSchema,
  productionSettingsSchema,
  storyBibleSchema,
  type CreateProductionInput,
  type ProductionSettings,
  type ShotSpec,
} from "@/lib/director/schema";
import type { Paginated, ProductionMessageDTO, ProductionStateDTO, ProductionSummaryDTO } from "@/lib/api/types";
import { toMessageDTOs, toProductionState, toProductionSummaries } from "./dto";
import { JOB, kickTick, tickKey } from "./lifecycle";
import { normalizeBible } from "./planner";
import { enqueueShotJob, resetShotForRegeneration } from "./post";
import {
  addMessage,
  jobActive,
  jobByDedupeKey,
  latestJob,
  listEpisodes,
  listMessages,
  listProductionShots,
  listShots,
  loadEpisode,
  loadProduction,
  loadShot,
  updateEpisode,
  updateProduction,
  updateShot,
} from "./store";

export { toProductionState } from "./dto";

const FINISHED: ProductionRow["status"][] = ["completed", "stopped", "failed"];

/** Server-side caps on user-provided settings (cost / load guards). */
function capSettings(s: ProductionSettings): ProductionSettings {
  return {
    ...s,
    concurrency: Math.min(Math.max(1, s.concurrency), 8),
    qa: { ...s.qa, maxRetriesPerShot: Math.min(s.qa.maxRetriesPerShot, 3) },
    selfEdit: { ...s.selfEdit, passes: Math.min(s.selfEdit.passes, 2) },
    characterIds: [...new Set(s.characterIds)].slice(0, 8),
    styleReferenceAssetIds: [...new Set(s.styleReferenceAssetIds)].slice(0, 6),
  };
}

async function validateOwnedRefs(userId: string, s: ProductionSettings): Promise<ProductionSettings> {
  let characterIds = s.characterIds;
  if (characterIds.length) {
    const rows = await db.select({ id: characters.id }).from(characters).where(and(eq(characters.userId, userId), inArray(characters.id, characterIds)));
    const ok = new Set(rows.map((r) => r.id));
    const missing = characterIds.filter((id) => !ok.has(id));
    if (missing.length) throw new HttpError(404, `Character ${missing[0]} not found`, "character_not_found");
    characterIds = characterIds.filter((id) => ok.has(id));
  }
  if (s.styleReferenceAssetIds.length) {
    const rows = await db.select({ id: assets.id, userId: assets.userId, isPublic: assets.isPublic, kind: assets.kind }).from(assets).where(inArray(assets.id, s.styleReferenceAssetIds));
    for (const id of s.styleReferenceAssetIds) {
      const a = rows.find((r) => r.id === id);
      if (!a || (a.userId !== null && a.userId !== userId && !a.isPublic)) throw new HttpError(404, `Style reference ${id} not found`, "input_not_found");
      if (a.kind !== "image") throw badRequest(`Style reference ${id} must be an image`);
    }
  }
  for (const [role, id] of Object.entries(s.models)) {
    if (id && !getModel(id)) throw badRequest(`Unknown ${role} model "${id}"`);
  }
  return { ...s, characterIds };
}


async function ownedProduction(id: string, userId: string): Promise<ProductionRow> {
  const prod = await loadProduction(id);
  if (!prod || prod.userId !== userId) throw notFound("Production");
  return prod;
}

export async function createProduction(userId: string, input: CreateProductionInput): Promise<ProductionRow> {
  const parsed = createProductionSchema.parse(input);
  // "Make videos like this": the format (own, public or built-in) shapes settings, planner prompts and cadence.
  const format = parsed.formatId ? await requireFormat(parsed.formatId, userId) : null;
  let settings = await validateOwnedRefs(userId, capSettings(parsed.settings));
  if (format) settings = applyFormatToSettings(settings, format.spec);
  if (settings.styleId) {
    if (!getStyle(settings.styleId)) throw badRequest(`Unknown style "${settings.styleId}"`);
    settings = applyStyleToSettings(settings, settings.styleId);
  }
  const title = parsed.title?.trim() || "Untitled production";
  const [row] = await db
    .insert(productions)
    .values({
      id: newId("prd"),
      userId,
      title,
      prompt: parsed.prompt.trim(),
      format: parsed.format,
      mode: parsed.mode,
      status: "planning",
      statusMessage: "Queued — the director is reading your prompt",
      aspectRatio: parsed.aspectRatio,
      style: parsed.style?.trim() || null,
      qualityTier: parsed.qualityTier,
      targetEpisodeSeconds: parsed.targetEpisodeSeconds,
      maxEpisodes: parsed.mode === "one_shot" ? 1 : parsed.maxEpisodes,
      budgetCredits: parsed.budgetCredits,
      autoApprove: parsed.autoApprove,
      settings,
      formatId: format?.id ?? null,
      isPublic: parsed.isPublic,
      publicSlug: parsed.isPublic ? makeSlug(title) : null,
    })
    .returning();
  const prod = row!;
  if (format) await incrementFormatUses(format.id);
  await addMessage(prod, {
    kind: "status",
    content: `Production started: ${parsed.mode === "one_shot" ? "a" : parsed.mode === "series" ? "a series of" : "an endless series of"} ~${parsed.targetEpisodeSeconds}s ${parsed.format.replace(/_/g, " ")}${parsed.mode === "one_shot" ? "" : " episodes"} in ${parsed.aspectRatio}${format ? `, following the "${format.name}" format` : ""}. Writing the story bible first.`,
    data: { stage: "created" },
  });
  await kickTick(prod.id, userId);
  return prod;
}

/** Full state for the studio UI: production + episodes + shots + recent messages (with asset DTOs). */
export async function getProductionState(id: string, viewerId: string | null): Promise<ProductionStateDTO | null> {
  const prod = await loadProduction(id);
  if (!prod) return null;
  const isOwner = !!viewerId && viewerId === prod.userId;
  if (!isOwner && !prod.isPublic) return null;
  return toProductionState(prod, isOwner);
}

/** Public watch page: by id or public slug (public productions only, unless the viewer owns it). */
export async function getWatchState(slugOrId: string, viewerId: string | null): Promise<ProductionStateDTO | null> {
  const [prod] = await db
    .select()
    .from(productions)
    .where(or(eq(productions.id, slugOrId), eq(productions.publicSlug, slugOrId)))
    .limit(1);
  if (!prod) return null;
  if (!prod.isPublic && prod.userId !== viewerId) return null;
  // Viewers get the read-only state (milestone messages only, no shot internals).
  const state = await toProductionState(prod, false, { shotEpisodes: 0 });
  return { ...state, shots: [] };
}

/** Title and logline of a public production, for the /watch page title and link previews. */
export async function getWatchMeta(slugOrId: string): Promise<{ title: string; logline: string | null } | null> {
  const [prod] = await db
    .select({ title: productions.title, logline: productions.logline, isPublic: productions.isPublic })
    .from(productions)
    .where(or(eq(productions.id, slugOrId), eq(productions.publicSlug, slugOrId)))
    .limit(1);
  return prod?.isPublic ? { title: prod.title, logline: prod.logline } : null;
}

export async function listProductions(userId: string, q: { limit?: number; cursor?: Date | null } = {}): Promise<Paginated<ProductionSummaryDTO>> {
  const page = await paginateByCreatedAt(q.limit ?? 30, q.cursor ?? null, (range) => {
    const where = and(eq(productions.userId, userId), range.before ? lt(productions.createdAt, range.before) : undefined, range.from ? gte(productions.createdAt, range.from) : undefined);
    const query = db.select().from(productions).where(where).orderBy(desc(productions.createdAt), desc(productions.id));
    return range.limit === null ? query : query.limit(range.limit);
  });
  return { items: await toProductionSummaries(page.items), nextCursor: page.nextCursor };
}

export interface ProductionPatchInput {
  title?: string;
  isPublic?: boolean;
  /** Partial settings, merged into the current ones. */
  settings?: Record<string, unknown>;
  budgetCredits?: number | null;
  maxEpisodes?: number | null;
}

function mergeSettings(current: ProductionSettings, patch: Record<string, unknown>): ProductionSettings {
  const merged: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    const cur = (current as Record<string, unknown>)[k];
    merged[k] = v && typeof v === "object" && !Array.isArray(v) && cur && typeof cur === "object" && !Array.isArray(cur) ? { ...cur, ...v } : v;
  }
  return productionSettingsSchema.parse(merged);
}

export async function updateProductionDetails(id: string, userId: string, patch: ProductionPatchInput): Promise<ProductionStateDTO> {
  const prod = await ownedProduction(id, userId);
  const next: Partial<ProductionRow> = {};
  if (patch.title !== undefined) {
    const t = patch.title.trim();
    if (!t) throw badRequest("Title cannot be empty");
    next.title = t.slice(0, 200);
    const slug = slugForRename(prod.publicSlug, next.title);
    if (slug) next.publicSlug = slug;
  }
  if (patch.isPublic !== undefined) {
    next.isPublic = patch.isPublic;
    if (patch.isPublic && !prod.publicSlug) next.publicSlug = makeSlug(next.title ?? prod.title);
  }
  if (patch.settings) {
    let merged = mergeSettings(prod.settings, patch.settings);
    if (merged.styleId !== prod.settings.styleId) {
      if (merged.styleId && !getStyle(merged.styleId)) throw badRequest(`Unknown style "${merged.styleId}"`);
      merged = applyStyleToSettings(merged, merged.styleId);
    }
    next.settings = await validateOwnedRefs(userId, capSettings(merged));
  }
  if (patch.budgetCredits !== undefined) next.budgetCredits = patch.budgetCredits;
  if (patch.maxEpisodes !== undefined && prod.mode !== "one_shot") next.maxEpisodes = patch.maxEpisodes;
  const updated = (await updateProduction(id, next)) ?? prod;
  if (patch.settings || patch.budgetCredits !== undefined || patch.maxEpisodes !== undefined) {
    await addMessage(updated, { role: "user", kind: "status", content: "Updated production settings.", data: { patch: Object.keys(patch) } });
    if (!FINISHED.includes(updated.status)) await kickTick(id, userId);
  }
  return toProductionState(updated, true);
}

/** Cancel every queued / running job and generation that belongs to the production. */
async function cancelProductionWork(prod: ProductionRow): Promise<void> {
  await cancelJobsByRef("production", prod.id);
  const eps = await listEpisodes(prod.id);
  for (const e of eps) await cancelJobsByRef("episode", e.id);
  const shotRows = await listProductionShots(prod.id);
  for (const s of shotRows) await cancelJobsByRef("shot", s.id);
  const pending = await db
    .select({ id: generations.id })
    .from(generations)
    .where(and(eq(generations.productionId, prod.id), inArray(generations.status, ["queued", "running"])));
  for (const g of pending) await cancelGeneration(g.id, prod.userId).catch(() => {});
}

export async function deleteProduction(id: string, userId: string): Promise<void> {
  const prod = await ownedProduction(id, userId);
  await updateProduction(id, { status: "stopped", statusMessage: "Deleted" });
  await cancelProductionWork(prod);
  await deleteStream(id).catch((err) => console.warn("[director] deleteStream failed:", err instanceof Error ? err.message : err));
  await db.delete(productions).where(eq(productions.id, id));
}

/** Post a steering note; returns the stored message. */
export async function postSteer(
  id: string,
  userId: string,
  message: string,
  scope: "next_episode" | "current_episode" | "remaining_shots" = "next_episode",
): Promise<typeof productionMessages.$inferSelect> {
  const prod = await ownedProduction(id, userId);
  const text = message.trim();
  if (!text) throw badRequest("The note is empty");
  const row = await addMessage(prod, { role: "user", kind: "steer", content: text, data: { scope } });
  if (FINISHED.includes(prod.status)) {
    await addMessage(prod, { kind: "chat", content: `Noted. This production is ${prod.status}; your note will apply if it continues.` });
    return row;
  }
  if (scope !== "next_episode") {
    // Re-plan the unfilmed shots of the episode in production (if it is already scripted).
    const eps = await listEpisodes(prod.id);
    const current = eps.find((e) => e.script && e.status !== "published" && e.status !== "failed");
    if (current) {
      await enqueue(JOB.replan, { episodeId: current.id, messageIds: [row.id] }, { userId, refType: "episode", refId: current.id, maxAttempts: 2 });
    }
  }
  await addMessage(prod, {
    kind: "chat",
    content: scope === "next_episode" ? "Got it — I'll work that into the next episode I write." : "Got it — re-planning the shots that haven't been filmed yet.",
    data: { steerId: row.id },
  });
  await kickTick(prod.id, userId);
  return row;
}

export async function steerProduction(id: string, userId: string, message: string, scope?: "next_episode" | "current_episode" | "remaining_shots"): Promise<void> {
  await postSteer(id, userId, message, scope);
}

export async function getProductionMessages(id: string, viewerId: string | null, limit = 200): Promise<ProductionMessageDTO[]> {
  const prod = await loadProduction(id);
  if (!prod || (prod.userId !== viewerId && !prod.isPublic)) throw notFound("Production");
  const rows = await listMessages(id, Math.min(500, Math.max(1, limit)));
  const visible = prod.userId === viewerId ? rows : rows.filter((m) => m.role === "director" && m.kind === "milestone");
  return toMessageDTOs(visible);
}

export async function pauseProduction(id: string, userId: string): Promise<void> {
  const prod = await ownedProduction(id, userId);
  if (FINISHED.includes(prod.status)) throw new HttpError(409, `The production is already ${prod.status}`, "production_finished");
  if (prod.status === "paused") return;
  await updateProduction(id, { status: "paused", statusMessage: "Paused — shots already rendering will finish" });
  await addMessage(prod, { role: "user", kind: "status", content: "Paused the production." });
}

export async function resumeProduction(id: string, userId: string): Promise<void> {
  const prod = await ownedProduction(id, userId);
  if (prod.status === "completed" || prod.status === "stopped") throw new HttpError(409, `The production is ${prod.status}`, "production_finished");
  if (prod.status !== "paused" && prod.status !== "failed") {
    await kickTick(id, userId);
    return;
  }
  const status: ProductionRow["status"] = prod.pendingApproval ? "awaiting_approval" : !prod.bible ? "planning" : "producing";
  await updateProduction(id, { status, statusMessage: "Resuming", lastError: null });
  await addMessage(prod, { role: "user", kind: "status", content: prod.status === "failed" ? "Retrying the production." : "Resumed the production." });
  await kickTick(id, userId);
}

export async function stopProduction(id: string, userId: string): Promise<void> {
  const prod = await ownedProduction(id, userId);
  if (prod.status === "stopped") return;
  await updateProduction(id, { status: "stopped", statusMessage: "Stopped", pendingApproval: null });
  await cancelProductionWork(prod);
  await endStream(id).catch((err) => console.warn("[director] endStream failed:", err instanceof Error ? err.message : err));
  await addMessage(prod, { role: "user", kind: "status", content: "Stopped the production. Everything published so far stays available." });
}

const storyboardEditsSchema = z.object({
  shots: z
    .array(
      z.object({
        id: z.string().optional(),
        key: z.string().optional(),
        keyframePrompt: z.string().max(4000).optional(),
        videoPrompt: z.string().max(4000).optional(),
        durationSec: z.number().min(1).max(20).optional(),
        action: z.string().max(2000).optional(),
        remove: z.boolean().optional(),
      }),
    )
    .max(200)
    .default([]),
});

export async function approveCheckpoint(id: string, userId: string, checkpoint: "bible" | "storyboard" | "cut", edits?: unknown): Promise<void> {
  const prod = await ownedProduction(id, userId);
  if (prod.pendingApproval !== checkpoint) {
    throw new HttpError(409, prod.pendingApproval ? `The production is waiting for "${prod.pendingApproval}" approval` : "Nothing is waiting for approval", "no_pending_approval");
  }
  const episodeIndex = checkpoint === "bible" ? null : prod.currentEpisode;
  if (edits !== undefined && edits !== null) {
    if (checkpoint === "bible") {
      if (!prod.bible) throw badRequest("There is no bible to edit");
      const patch = storyBibleSchema.partial().parse((edits as { bible?: unknown }).bible ?? edits);
      const slug = patch.title ? slugForRename(prod.publicSlug, patch.title) : null;
      await updateProduction(id, {
        bible: normalizeBible({ ...prod.bible, ...patch }),
        ...(patch.title ? { title: patch.title.slice(0, 200) } : {}),
        ...(slug ? { publicSlug: slug } : {}),
        ...(patch.logline ? { logline: patch.logline } : {}),
      });
    } else if (checkpoint === "storyboard") {
      const parsed = storyboardEditsSchema.parse(edits);
      const ep = (await listEpisodes(id)).find((e) => e.index === prod.currentEpisode);
      if (ep) {
        const shotRows = await listShots(ep.id);
        for (const e of parsed.shots) {
          const shot = shotRows.find((s) => s.id === e.id || (e.key && s.spec.key === e.key));
          if (!shot) continue;
          if (e.remove) {
            await updateShot(shot.id, { status: "skipped" });
            continue;
          }
          const spec: ShotSpec = {
            ...shot.spec,
            ...(e.keyframePrompt ? { keyframePrompt: e.keyframePrompt } : {}),
            ...(e.videoPrompt ? { videoPrompt: e.videoPrompt } : {}),
            ...(e.durationSec ? { durationSec: e.durationSec } : {}),
            ...(e.action ? { action: e.action } : {}),
          };
          await updateShot(shot.id, { spec, ...(e.keyframePrompt ? { keyframeAssetId: null, status: "pending" as const } : {}) });
        }
      }
    }
  }
  await addMessage(prod, { role: "user", kind: "approval", content: `Approved the ${checkpoint === "cut" ? "cut" : checkpoint}.`, data: { checkpoint, episodeIndex } });
  const status: ProductionRow["status"] = checkpoint === "bible" ? "casting" : checkpoint === "cut" ? "publishing" : "producing";
  await updateProduction(id, { pendingApproval: null, status, statusMessage: "Approved — continuing" });
  await kickTick(id, userId);
}

export async function regenerateShot(shotId: string, userId: string, changes?: { videoPrompt?: string; keyframePrompt?: string; modelId?: string }): Promise<void> {
  const shot = await loadShot(shotId);
  if (!shot || shot.userId !== userId) throw notFound("Shot");
  const prod = await ownedProduction(shot.productionId, userId);
  if (prod.status === "stopped") throw new HttpError(409, "The production was stopped", "production_finished");
  if (!prod.bible) throw new HttpError(409, "The production has no story bible yet", "not_ready");
  if (changes?.modelId) {
    const model = getModel(changes.modelId);
    if (!model || model.modality !== "video") throw badRequest(`Unknown video model "${changes.modelId}"`);
  }
  const running = await latestJob(JOB.shot, "shot", shot.id);
  if (jobActive(running)) await cancelJobsByRef("shot", shot.id);
  const reset = await resetShotForRegeneration(shot, changes);
  if (!reset) throw notFound("Shot");
  const episode = await loadEpisode(shot.episodeId);
  // Re-cut (and re-publish as a director's cut) once the new take is ready.
  if (episode && episode.script) await updateEpisode(episode.id, { status: "generating" });
  if (FINISHED.includes(prod.status) || prod.status === "paused") {
    await updateProduction(prod.id, { status: "producing", statusMessage: "Director's cut: reshooting a shot", lastError: null });
  }
  const tick = await jobByDedupeKey(tickKey(prod.id));
  await enqueueShotJob(reset, { parentJobId: tick?.id ?? null, modelId: changes?.modelId ?? null });
  await addMessage(prod, {
    role: "user",
    kind: "action",
    content: `Reshoot shot ${shot.spec.key}${changes?.modelId ? ` with ${getModel(changes.modelId)?.name ?? changes.modelId}` : ""}${changes?.videoPrompt || changes?.keyframePrompt ? " with a revised prompt" : ""}.`,
    data: { shotId },
  });
  await kickTick(prod.id, userId);
}
