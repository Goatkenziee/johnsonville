import "server-only";
/**
 * Data access for the Director: productions / episodes / shots / messages, with the
 * realtime events the studio UI listens to after every visible state change.
 */
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { db } from "@/server/db";
import {
  episodes,
  generations,
  jobs,
  productionMessages,
  productions,
  shots,
  type EpisodeRow,
  type JobRow,
  type ProductionMessageKind,
  type ProductionMessageRole,
  type ProductionRow,
  type ShotRow,
} from "@/server/db/schema";
import { publish } from "@/server/events/bus";
import { newId } from "@/lib/ids";

export type ProductionPatch = Partial<Omit<ProductionRow, "id" | "userId" | "createdAt">>;
export type EpisodePatch = Partial<Omit<EpisodeRow, "id" | "productionId" | "userId" | "createdAt">>;
export type ShotPatch = Partial<Omit<ShotRow, "id" | "productionId" | "episodeId" | "userId" | "createdAt">>;

export async function loadProduction(id: string): Promise<ProductionRow | null> {
  const [row] = await db.select().from(productions).where(eq(productions.id, id)).limit(1);
  return row ?? null;
}

export async function updateProduction(id: string, patch: ProductionPatch): Promise<ProductionRow | null> {
  const [row] = await db
    .update(productions)
    .set({ ...patch, updatedAt: sql`now()` })
    .where(eq(productions.id, id))
    .returning();
  if (row) {
    publish({
      type: "production.updated",
      userId: row.userId,
      id,
      data: { status: row.status, statusMessage: row.statusMessage, pendingApproval: row.pendingApproval, currentEpisode: row.currentEpisode },
    });
  }
  return row ?? null;
}

/**
 * Set status (+ message) unless the production is finished (stopped / completed / failed)
 * or — for anything but another pause — paused by the user meanwhile.
 */
export async function setProductionStatus(
  id: string,
  status: ProductionRow["status"],
  statusMessage: string | null,
  extra: ProductionPatch = {},
): Promise<ProductionRow | null> {
  const blocked: ProductionRow["status"][] = status === "paused" ? ["stopped", "completed", "failed"] : ["stopped", "completed", "failed", "paused"];
  const [row] = await db
    .update(productions)
    .set({ status, statusMessage, ...extra, updatedAt: sql`now()` })
    .where(and(eq(productions.id, id), notInArray(productions.status, blocked)))
    .returning();
  if (row) {
    publish({
      type: "production.updated",
      userId: row.userId,
      id,
      data: { status: row.status, statusMessage: row.statusMessage, pendingApproval: row.pendingApproval },
    });
  }
  return row ?? null;
}

export async function loadEpisode(id: string): Promise<EpisodeRow | null> {
  const [row] = await db.select().from(episodes).where(eq(episodes.id, id)).limit(1);
  return row ?? null;
}

export async function listEpisodes(productionId: string): Promise<EpisodeRow[]> {
  return db.select().from(episodes).where(eq(episodes.productionId, productionId)).orderBy(asc(episodes.index));
}

export async function updateEpisode(id: string, patch: EpisodePatch): Promise<EpisodeRow | null> {
  const [row] = await db
    .update(episodes)
    .set({ ...patch, updatedAt: sql`now()` })
    .where(eq(episodes.id, id))
    .returning();
  if (row) {
    publish({ type: "episode.updated", userId: row.userId, id, data: { productionId: row.productionId, status: row.status, index: row.index } });
  }
  return row ?? null;
}

/** Create episode N (idempotent on (productionId, index)). */
export async function ensureEpisode(prod: ProductionRow, index: number): Promise<EpisodeRow> {
  await db
    .insert(episodes)
    .values({ id: newId("epi"), productionId: prod.id, userId: prod.userId, index, status: "planned" })
    .onConflictDoNothing();
  const [row] = await db
    .select()
    .from(episodes)
    .where(and(eq(episodes.productionId, prod.id), eq(episodes.index, index)))
    .limit(1);
  publish({ type: "episode.updated", userId: prod.userId, id: row!.id, data: { productionId: prod.id, status: row!.status, index } });
  return row!;
}

export async function loadShot(id: string): Promise<ShotRow | null> {
  const [row] = await db.select().from(shots).where(eq(shots.id, id)).limit(1);
  return row ?? null;
}

export async function listShots(episodeId: string): Promise<ShotRow[]> {
  return db.select().from(shots).where(eq(shots.episodeId, episodeId)).orderBy(asc(shots.index));
}

export async function listProductionShots(productionId: string, episodeIds?: string[]): Promise<ShotRow[]> {
  if (episodeIds && !episodeIds.length) return [];
  return db
    .select()
    .from(shots)
    .where(and(eq(shots.productionId, productionId), episodeIds ? inArray(shots.episodeId, episodeIds) : undefined))
    .orderBy(asc(shots.episodeId), asc(shots.index));
}

export async function updateShot(id: string, patch: ShotPatch): Promise<ShotRow | null> {
  const [row] = await db
    .update(shots)
    .set({ ...patch, updatedAt: sql`now()` })
    .where(eq(shots.id, id))
    .returning();
  if (row) {
    publish({
      type: "shot.updated",
      userId: row.userId,
      id,
      data: { productionId: row.productionId, episodeId: row.episodeId, status: row.status, index: row.index },
    });
    // The episode's progress bar moves whenever a shot lands.
    if (patch.status && ["ready", "failed", "skipped"].includes(patch.status)) {
      publish({ type: "episode.updated", userId: row.userId, id: row.episodeId, data: { productionId: row.productionId, shotId: row.id, shotStatus: row.status } });
    }
  }
  return row ?? null;
}

/** Append generation ids to a shot (dedupes). */
export async function addShotGenerations(id: string, genIds: string[]): Promise<void> {
  if (!genIds.length) return;
  const shot = await loadShot(id);
  if (!shot) return;
  const merged = [...new Set([...shot.generationIds, ...genIds])];
  await db.update(shots).set({ generationIds: merged, updatedAt: sql`now()` }).where(eq(shots.id, id));
}

export async function addMessage(
  prod: Pick<ProductionRow, "id" | "userId">,
  msg: { role?: ProductionMessageRole; kind?: ProductionMessageKind; content: string; data?: Record<string, unknown> | null },
): Promise<typeof productionMessages.$inferSelect> {
  const [row] = await db
    .insert(productionMessages)
    .values({
      id: newId("msg"),
      productionId: prod.id,
      userId: prod.userId,
      role: msg.role ?? "director",
      kind: msg.kind ?? "action",
      content: msg.content.slice(0, 8000),
      data: msg.data ?? null,
    })
    .returning();
  publish({ type: "production.message", userId: prod.userId, id: prod.id, data: { messageId: row!.id, kind: row!.kind, role: row!.role } });
  return row!;
}

export async function listMessages(productionId: string, limit = 200): Promise<Array<typeof productionMessages.$inferSelect>> {
  const rows = await db
    .select()
    .from(productionMessages)
    .where(eq(productionMessages.productionId, productionId))
    .orderBy(desc(productionMessages.createdAt), desc(productionMessages.id))
    .limit(limit);
  return rows.reverse();
}

/** Unconsumed steering notes, oldest first. */
export async function pendingSteers(productionId: string, scopes?: string[]): Promise<Array<typeof productionMessages.$inferSelect>> {
  const rows = await db
    .select()
    .from(productionMessages)
    .where(and(eq(productionMessages.productionId, productionId), eq(productionMessages.kind, "steer"), isNull(productionMessages.consumedAt)))
    .orderBy(asc(productionMessages.createdAt));
  if (!scopes) return rows;
  return rows.filter((r) => scopes.includes(String((r.data as { scope?: string } | null)?.scope ?? "next_episode")));
}

export async function markSteersConsumed(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await db.update(productionMessages).set({ consumedAt: sql`now()` }).where(inArray(productionMessages.id, ids));
}

/** Has the user approved `checkpoint` (for episode `episodeIndex` when relevant)? */
export async function hasApproval(productionId: string, checkpoint: string, episodeIndex: number | null): Promise<boolean> {
  const rows = await db
    .select({ data: productionMessages.data })
    .from(productionMessages)
    .where(and(eq(productionMessages.productionId, productionId), eq(productionMessages.kind, "approval")));
  return rows.some((r) => {
    const d = (r.data ?? {}) as { checkpoint?: string; episodeIndex?: number | null };
    return d.checkpoint === checkpoint && (episodeIndex === null || d.episodeIndex === episodeIndex);
  });
}

/** Credits actually spent by the production's generations (failed / canceled ones are refunded). */
export async function computeSpentCredits(productionId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<string | number | null>`coalesce(sum(${generations.costCredits}), 0)` })
    .from(generations)
    .where(and(eq(generations.productionId, productionId), notInArray(generations.status, ["failed", "canceled"])));
  return Number(row?.total ?? 0) || 0;
}

/** Most recent job of `type` for a ref (refType/refId). */
export async function latestJob(type: string, refType: string, refId: string): Promise<JobRow | null> {
  const [row] = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.type, type), eq(jobs.refType, refType), eq(jobs.refId, refId)))
    .orderBy(desc(jobs.createdAt))
    .limit(1);
  return row ?? null;
}

export async function jobByDedupeKey(key: string): Promise<JobRow | null> {
  const [row] = await db.select().from(jobs).where(eq(jobs.dedupeKey, key)).limit(1);
  return row ?? null;
}

/** Active (not finished) jobs for many refs of one type. */
export async function activeJobsByRef(type: string, refType: string, refIds: string[]): Promise<Set<string>> {
  if (!refIds.length) return new Set();
  const rows = await db
    .select({ refId: jobs.refId })
    .from(jobs)
    .where(
      and(
        eq(jobs.type, type),
        eq(jobs.refType, refType),
        inArray(jobs.refId, refIds),
        inArray(jobs.status, ["queued", "running", "waiting"]),
      ),
    );
  return new Set(rows.map((r) => r.refId!).filter(Boolean));
}

export const ACTIVE_JOB_STATUSES: JobRow["status"][] = ["queued", "running", "waiting"];
export function jobActive(job: Pick<JobRow, "status"> | null | undefined): boolean {
  return !!job && ACTIVE_JOB_STATUSES.includes(job.status);
}
