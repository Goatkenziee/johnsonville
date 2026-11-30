import "server-only";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { assets, projects, type AssetRow } from "@/server/db/schema";
import { storage } from "@/server/storage";
import { badRequest, notFound } from "@/server/http";
import { newId } from "@/lib/ids";
import type { ProjectDTO } from "@/lib/api/types";

/** Projects group generations, uploads and renders (library filter, Director outputs). */

export const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).optional(),
});

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    coverAssetId: z.string().min(1).nullable().optional(),
  })
  .strict();

type ProjectRow = typeof projects.$inferSelect;

const MAX_PROJECTS_PER_USER = 500;

async function coverUrl(asset: AssetRow | undefined): Promise<string | null> {
  if (!asset) return null;
  const key = asset.thumbnailKey ?? asset.posterKey ?? (asset.kind === "image" ? asset.storageKey : null);
  return key ? storage().signedUrl(key) : null;
}

async function toProjectDTOs(rows: ProjectRow[]): Promise<ProjectDTO[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const counts = await db
    .select({ projectId: assets.projectId, n: sql<number>`count(*)::int` })
    .from(assets)
    .where(and(inArray(assets.projectId, ids), isNull(assets.deletedAt)))
    .groupBy(assets.projectId);
  const countBy = new Map(counts.map((c) => [c.projectId, Number(c.n)]));

  // Explicit covers first; otherwise the newest visual asset in the project.
  const explicitIds = rows.map((r) => r.coverAssetId).filter((v): v is string => !!v);
  const explicit = explicitIds.length
    ? await db.select().from(assets).where(and(inArray(assets.id, explicitIds), isNull(assets.deletedAt)))
    : [];
  const explicitBy = new Map(explicit.map((a) => [a.id, a]));
  const needFallback = rows.filter((r) => !r.coverAssetId || !explicitBy.has(r.coverAssetId)).map((r) => r.id);
  const fallbackBy = new Map<string, AssetRow>();
  if (needFallback.length) {
    const latest = await db
      .selectDistinctOn([assets.projectId])
      .from(assets)
      .where(and(inArray(assets.projectId, needFallback), isNull(assets.deletedAt), inArray(assets.kind, ["image", "video"])))
      .orderBy(assets.projectId, desc(assets.createdAt));
    for (const a of latest) if (a.projectId) fallbackBy.set(a.projectId, a);
  }

  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      coverUrl: await coverUrl((r.coverAssetId ? explicitBy.get(r.coverAssetId) : undefined) ?? fallbackBy.get(r.id)),
      assetCount: countBy.get(r.id) ?? 0,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
  );
}

async function ownedProject(userId: string, id: string): Promise<ProjectRow> {
  const [row] = await db.select().from(projects).where(and(eq(projects.id, id), eq(projects.userId, userId))).limit(1);
  if (!row) throw notFound("Project");
  return row;
}

export async function listProjects(userId: string): Promise<ProjectDTO[]> {
  const rows = await db.select().from(projects).where(eq(projects.userId, userId)).orderBy(desc(projects.updatedAt));
  return toProjectDTOs(rows);
}

export async function getProject(userId: string, id: string): Promise<ProjectDTO> {
  return (await toProjectDTOs([await ownedProject(userId, id)]))[0]!;
}

export async function createProject(userId: string, input: z.input<typeof createProjectSchema>): Promise<ProjectDTO> {
  const data = createProjectSchema.parse(input);
  const [{ n }] = (await db
    .select({ n: sql<number>`count(*)::int` })
    .from(projects)
    .where(eq(projects.userId, userId))) as [{ n: number }];
  if (Number(n) >= MAX_PROJECTS_PER_USER) throw badRequest(`You can have at most ${MAX_PROJECTS_PER_USER} projects`);
  const [row] = await db
    .insert(projects)
    .values({ id: newId("prj"), userId, name: data.name, description: data.description || null })
    .returning();
  return (await toProjectDTOs([row!]))[0]!;
}

export async function updateProject(userId: string, id: string, input: z.input<typeof updateProjectSchema>): Promise<ProjectDTO> {
  const patch = updateProjectSchema.parse(input);
  await ownedProject(userId, id);
  if (patch.coverAssetId) {
    const [a] = await db
      .select({ id: assets.id })
      .from(assets)
      .where(and(eq(assets.id, patch.coverAssetId), eq(assets.userId, userId), isNull(assets.deletedAt)))
      .limit(1);
    if (!a) throw badRequest("Cover asset not found");
  }
  const [row] = await db
    .update(projects)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description || null } : {}),
      ...(patch.coverAssetId !== undefined ? { coverAssetId: patch.coverAssetId } : {}),
      updatedAt: sql`now()`,
    })
    .where(and(eq(projects.id, id), eq(projects.userId, userId)))
    .returning();
  return (await toProjectDTOs([row!]))[0]!;
}

/** Delete a project. Its assets and generations stay in the library (project link cleared). */
export async function deleteProject(userId: string, id: string): Promise<void> {
  await ownedProject(userId, id);
  await db.delete(projects).where(and(eq(projects.id, id), eq(projects.userId, userId)));
}
