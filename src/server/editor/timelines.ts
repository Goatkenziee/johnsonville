import "server-only";
/**
 * Timelines (edit decision lists) and render records: CRUD with optimistic concurrency,
 * asset access checks, DTO mapping and render enqueueing.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { newId } from "@/lib/ids";
import type { AssetDTO, RenderDTO, TimelineDTO } from "@/lib/api/types";
import {
  renderSettingsSchema,
  timelineDurationMs,
  timelineSchema,
  type RenderSettings,
  type Timeline,
} from "@/lib/timeline/schema";
import { getAssets, toAssetDTO } from "@/server/assets";
import { db } from "@/server/db";
import { episodes, productions, renders, timelines, type RenderRow, type TimelineRow } from "@/server/db/schema";
import { publish } from "@/server/events/bus";
import { badRequest, HttpError, notFound } from "@/server/http";
import { enqueue } from "@/server/jobs/queue";
import { canUseAsset } from "./access";
import { timelineAssetIds, timelineLimitError } from "./graph";

export const RENDER_JOB = "render.timeline";

export interface RenderJobPayload {
  renderId: string;
  /**
   * Snapshot of the timeline at enqueue time (the render matches `timelineVersion`).
   * Omitted -> the job renders the timeline as it is when the job runs.
   */
  timeline?: Timeline;
  title?: string;
}

/** Reject timelines that reference assets the user may not use. Missing assets are allowed
 * at save time (they surface as a clear error when rendering). */
async function assertAssetsUsable(userId: string, assetIds: string[]): Promise<void> {
  if (!assetIds.length) return;
  const rows = await getAssets(assetIds);
  const denied = rows.filter((r) => !canUseAsset(r, userId)).map((r) => r.id);
  if (denied.length) {
    throw new HttpError(403, "The timeline references media you don't have access to", "forbidden", { assetIds: denied });
  }
}

/** Verify the production / episode belong to the user; returns the effective production id. */
async function resolveProductionLink(
  userId: string,
  productionId?: string | null,
  episodeId?: string | null,
): Promise<string | null> {
  if (productionId) {
    const [p] = await db
      .select({ userId: productions.userId })
      .from(productions)
      .where(eq(productions.id, productionId))
      .limit(1);
    if (!p || p.userId !== userId) throw notFound("Production");
  }
  if (episodeId) {
    const [e] = await db
      .select({ userId: episodes.userId, productionId: episodes.productionId })
      .from(episodes)
      .where(eq(episodes.id, episodeId))
      .limit(1);
    if (!e || e.userId !== userId) throw notFound("Episode");
    if (productionId && e.productionId !== productionId) throw badRequest("Episode does not belong to that production");
    return e.productionId;
  }
  return productionId ?? null;
}

/** Schema-validate a timeline and enforce the renderer's size limits (400 on violation). */
function parseTimeline(data: Timeline): Timeline {
  const parsed = timelineSchema.parse(data);
  const limit = timelineLimitError(parsed, timelineDurationMs(parsed));
  if (limit) throw badRequest(limit);
  return parsed;
}

function publishTimeline(row: TimelineRow) {
  publish({
    type: "timeline.updated",
    userId: row.userId,
    id: row.id,
    data: { version: row.version, productionId: row.productionId, episodeId: row.episodeId },
  });
}

export async function createTimeline(
  userId: string,
  data: Timeline,
  opts: { name?: string; productionId?: string; episodeId?: string } = {},
): Promise<TimelineRow> {
  const parsed = parseTimeline(data);
  await assertAssetsUsable(userId, timelineAssetIds(parsed));
  const productionId = await resolveProductionLink(userId, opts.productionId, opts.episodeId);
  const [row] = await db
    .insert(timelines)
    .values({
      id: newId("tml"),
      userId,
      productionId,
      episodeId: opts.episodeId ?? null,
      name: opts.name?.trim() || "Untitled edit",
      data: parsed,
      version: 1,
    })
    .returning();
  publishTimeline(row!);
  return row!;
}

/**
 * Replace a timeline's data. With `expectedVersion`, the write only succeeds when the stored
 * version still matches (optimistic concurrency) — otherwise HttpError 409 with
 * `details.currentVersion`. Each successful write increments `version`.
 */
export async function updateTimeline(
  id: string,
  userId: string,
  data: Timeline,
  expectedVersion?: number,
  opts: { name?: string } = {},
): Promise<TimelineRow> {
  const parsed = parseTimeline(data);
  const existing = await getTimelineForUser(id, userId);
  // Only newly added media needs an access check (keeps old edits saveable if a shared
  // asset later becomes private).
  const before = new Set(timelineAssetIds(existing.data));
  await assertAssetsUsable(
    userId,
    timelineAssetIds(parsed).filter((a) => !before.has(a)),
  );
  const conds = [eq(timelines.id, id), eq(timelines.userId, userId)];
  if (expectedVersion !== undefined) conds.push(eq(timelines.version, expectedVersion));
  const [row] = await db
    .update(timelines)
    .set({
      data: parsed,
      version: sql`${timelines.version} + 1`,
      updatedAt: sql`now()`,
      ...(opts.name?.trim() ? { name: opts.name.trim() } : {}),
    })
    .where(and(...conds))
    .returning();
  if (!row) {
    const [current] = await db
      .select({ version: timelines.version, userId: timelines.userId })
      .from(timelines)
      .where(eq(timelines.id, id))
      .limit(1);
    if (!current || current.userId !== userId) throw notFound("Timeline");
    throw new HttpError(
      409,
      `This timeline was changed elsewhere (now version ${current.version}, you edited version ${expectedVersion}). Reload and reapply your changes.`,
      "version_conflict",
      { currentVersion: current.version },
    );
  }
  publishTimeline(row);
  return row;
}

export async function getTimelineById(id: string): Promise<TimelineRow | null> {
  const [row] = await db.select().from(timelines).where(eq(timelines.id, id)).limit(1);
  return row ?? null;
}

export async function getTimelineForUser(id: string, userId: string): Promise<TimelineRow> {
  const row = await getTimelineById(id);
  if (!row || row.userId !== userId) throw notFound("Timeline");
  return row;
}

export async function listTimelines(
  userId: string,
  opts: { productionId?: string; episodeId?: string; limit?: number } = {},
): Promise<TimelineRow[]> {
  const conds = [eq(timelines.userId, userId)];
  if (opts.productionId) conds.push(eq(timelines.productionId, opts.productionId));
  if (opts.episodeId) conds.push(eq(timelines.episodeId, opts.episodeId));
  return db
    .select()
    .from(timelines)
    .where(and(...conds))
    .orderBy(desc(timelines.updatedAt))
    .limit(Math.min(200, Math.max(1, opts.limit ?? 50)));
}

/** Asset DTOs (signed URLs) for the given ids that `userId` may use. */
async function usableAssetDTOs(userId: string, ids: string[]): Promise<Map<string, AssetDTO>> {
  const rows = (await getAssets([...new Set(ids)])).filter((r) => canUseAsset(r, userId));
  const dtos = await Promise.all(rows.map(toAssetDTO));
  return new Map(dtos.map((d) => [d.id, d]));
}

function timelineDTO(row: TimelineRow, assets: Map<string, AssetDTO>): TimelineDTO {
  const map: Record<string, AssetDTO> = {};
  for (const id of timelineAssetIds(row.data)) {
    const dto = assets.get(id);
    if (dto) map[id] = dto;
  }
  return {
    id: row.id,
    name: row.name,
    productionId: row.productionId,
    episodeId: row.episodeId,
    data: row.data,
    version: row.version,
    assets: map,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function toTimelineDTO(row: TimelineRow): Promise<TimelineDTO> {
  return timelineDTO(row, await usableAssetDTOs(row.userId, timelineAssetIds(row.data)));
}

export async function toTimelineDTOs(rows: TimelineRow[]): Promise<TimelineDTO[]> {
  if (!rows.length) return [];
  const byUser = new Map<string, string[]>();
  for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), ...timelineAssetIds(r.data)]);
  const assets = new Map<string, AssetDTO>();
  for (const [userId, ids] of byUser) for (const [k, v] of await usableAssetDTOs(userId, ids)) assets.set(k, v);
  return rows.map((r) => timelineDTO(r, assets));
}

// ---------------------------------------------------------------------------
// Renders
// ---------------------------------------------------------------------------

export function publishRender(row: Pick<RenderRow, "id" | "userId" | "status" | "progress" | "timelineId" | "outputAssetId" | "error" | "episodeId" | "productionId">) {
  publish({
    type: "render.updated",
    userId: row.userId,
    id: row.id,
    data: {
      status: row.status,
      progress: row.progress,
      timelineId: row.timelineId,
      outputAssetId: row.outputAssetId,
      productionId: row.productionId,
      episodeId: row.episodeId,
      ...(row.error ? { error: row.error } : {}),
    },
  });
}

/**
 * Create a renders row and enqueue `render.timeline` with a snapshot of the timeline.
 * Pass `opts.parentJobId` to run it as a child of a director job (the parent is woken
 * when the render finishes).
 */
export async function enqueueRender(
  userId: string,
  timelineId: string,
  settings: Partial<RenderSettings>,
  opts: { parentJobId?: string; priority?: number } = {},
): Promise<RenderRow> {
  const timeline = await getTimelineForUser(timelineId, userId);
  const parsed = renderSettingsSchema.parse(settings ?? {});
  if (!(timelineDurationMs(timeline.data) > 0)) throw badRequest("The timeline is empty: add at least one clip before rendering");
  const id = newId("rnd");
  const [row] = await db
    .insert(renders)
    .values({
      id,
      userId,
      timelineId,
      timelineVersion: timeline.version,
      productionId: timeline.productionId,
      episodeId: timeline.episodeId,
      status: "queued",
      progress: 0,
      settings: parsed,
    })
    .returning();
  const payload: RenderJobPayload = { renderId: id, timeline: timeline.data, title: timeline.name };
  try {
    await enqueue(RENDER_JOB, payload as unknown as Record<string, unknown>, {
      userId,
      refType: "render",
      refId: id,
      maxAttempts: 2,
      priority: opts.priority ?? (parsed.preview ? 1 : 0),
      parentJobId: opts.parentJobId ?? null,
    });
  } catch (err) {
    await db
      .update(renders)
      .set({ status: "failed", error: "Couldn't queue the render", completedAt: sql`now()` })
      .where(eq(renders.id, id));
    throw err;
  }
  publishRender(row!);
  return row!;
}

export async function getRenderById(id: string): Promise<RenderRow | null> {
  const [row] = await db.select().from(renders).where(eq(renders.id, id)).limit(1);
  return row ?? null;
}

export async function getRenderForUser(id: string, userId: string): Promise<RenderRow> {
  const row = await getRenderById(id);
  if (!row || row.userId !== userId) throw notFound("Render");
  return row;
}

export async function listRenders(userId: string, opts: { timelineId?: string; limit?: number } = {}): Promise<RenderRow[]> {
  const conds = [eq(renders.userId, userId)];
  if (opts.timelineId) conds.push(eq(renders.timelineId, opts.timelineId));
  return db
    .select()
    .from(renders)
    .where(and(...conds))
    .orderBy(desc(renders.createdAt))
    .limit(Math.min(200, Math.max(1, opts.limit ?? 50)));
}

function renderDTO(row: RenderRow, assets: Map<string, AssetDTO>): RenderDTO {
  return {
    id: row.id,
    timelineId: row.timelineId,
    status: row.status,
    progress: row.progress,
    settings: row.settings,
    output: row.outputAssetId ? (assets.get(row.outputAssetId) ?? null) : null,
    subtitles: row.subtitleAssetId ? (assets.get(row.subtitleAssetId) ?? null) : null,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

export async function toRenderDTOs(rows: RenderRow[]): Promise<RenderDTO[]> {
  if (!rows.length) return [];
  const assets = new Map<string, AssetDTO>();
  const byUser = new Map<string, string[]>();
  for (const r of rows) {
    const ids = [r.outputAssetId, r.subtitleAssetId].filter((x): x is string => !!x);
    byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), ...ids]);
  }
  for (const [userId, ids] of byUser) for (const [k, v] of await usableAssetDTOs(userId, ids)) assets.set(k, v);
  return rows.map((r) => renderDTO(r, assets));
}

export async function toRenderDTO(row: RenderRow): Promise<RenderDTO> {
  return (await toRenderDTOs([row]))[0]!;
}
