import "server-only";
/**
 * Formats service ("make videos like this"): create (+ enqueue analysis), list, read,
 * edit, delete and resolve a format into the FormatSpec the Director plans with.
 * Built-in starter formats (FORMAT_LIBRARY) are addressed as `builtin:<slug>` and are
 * read-only; "Save to my formats" copies one into a user row (createFormat libraryId).
 */
import { and, desc, eq, gte, lt, or, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { formats, type FormatRow } from "@/server/db/schema";
import { getAsset, paginateByCreatedAt } from "@/server/assets";
import { HttpError, badRequest, notFound } from "@/server/http";
import { enqueue } from "@/server/jobs";
import { publish } from "@/server/events/bus";
import { newId } from "@/lib/ids";
import type { FormatDTO, Paginated } from "@/lib/api/types";
import {
  BUILTIN_FORMAT_PREFIX,
  FORMAT_LIBRARY,
  formatSpecSchema,
  getLibraryFormat,
  normalizeFormatSpec,
  type CreateFormatInput,
  type FormatSpec,
  type LibraryFormat,
  type UpdateFormatInput,
} from "@/lib/director/format";
import { detectPlatform } from "./meta";

export const FORMAT_JOB = "format.analyze";

function builtinDTO(f: LibraryFormat): FormatDTO {
  const epoch = new Date(0).toISOString();
  return {
    id: `${BUILTIN_FORMAT_PREFIX}${f.slug}`,
    name: f.name,
    description: f.description,
    sourceUrl: null,
    sourcePlatform: "other",
    sourceAssetId: null,
    sourceMeta: { analyzer: "library" },
    spec: f.spec,
    status: "ready",
    error: null,
    isPublic: true,
    usesCount: 0,
    builtin: true,
    isOwner: false,
    thumbnailUrl: null,
    createdAt: epoch,
    updatedAt: epoch,
  };
}

export function toFormatDTO(row: FormatRow, viewerId: string | null): FormatDTO {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    sourceUrl: row.sourceUrl,
    sourcePlatform: row.sourcePlatform,
    sourceAssetId: row.sourceAssetId,
    sourceMeta: row.sourceMeta ?? {},
    spec: row.spec,
    status: row.status,
    error: row.error,
    isPublic: row.isPublic,
    usesCount: row.usesCount,
    builtin: false,
    isOwner: !!viewerId && viewerId === row.userId,
    thumbnailUrl: row.sourceMeta?.thumbnailUrl ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function builtinFormats(): FormatDTO[] {
  return FORMAT_LIBRARY.map(builtinDTO);
}

export async function loadFormat(id: string): Promise<FormatRow | null> {
  const [row] = await db.select().from(formats).where(eq(formats.id, id)).limit(1);
  return row ?? null;
}

function emit(row: Pick<FormatRow, "id" | "userId" | "status">): void {
  publish({ type: "format.updated", userId: row.userId, id: row.id, data: { status: row.status } });
}

/** Patch a format row (+ realtime event). Used by the analyze job. */
export async function patchFormat(id: string, patch: Partial<Omit<FormatRow, "id" | "userId" | "createdAt">>): Promise<FormatRow | null> {
  const [row] = await db
    .update(formats)
    .set({ ...patch, updatedAt: sql`now()` })
    .where(eq(formats.id, id))
    .returning();
  if (row) emit(row);
  return row ?? null;
}

export async function createFormat(input: { userId: string } & CreateFormatInput): Promise<FormatRow> {
  const { userId } = input;
  const name = input.name?.trim();
  const notes = input.notes?.trim() || undefined;

  // Copy a starter format into the user's library: instantly ready, no analysis.
  if (input.libraryId) {
    const lib = getLibraryFormat(input.libraryId.replace(BUILTIN_FORMAT_PREFIX, ""));
    if (!lib) throw notFound("Library format");
    const [row] = await db
      .insert(formats)
      .values({ id: newId("fmt"), userId, name: name || lib.name, description: lib.description, sourcePlatform: "other", sourceMeta: { analyzer: "library", notes }, spec: { ...lib.spec, name: name || lib.name }, status: "ready" })
      .returning();
    emit(row!);
    return row!;
  }

  let url: string | undefined;
  if (input.url) {
    try {
      const u = new URL(input.url);
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("protocol");
      url = u.toString();
    } catch {
      throw badRequest("url must be a valid http(s) link");
    }
  }
  let assetId: string | undefined;
  if (input.assetId) {
    const asset = await getAsset(input.assetId);
    if (!asset || asset.deletedAt || (asset.userId !== null && asset.userId !== userId && !asset.isPublic)) throw new HttpError(404, "Reference video not found", "input_not_found");
    if (asset.kind !== "video" && asset.kind !== "audio") throw badRequest("The reference must be a video (or audio) file");
    assetId = asset.id;
  }

  const [row] = await db
    .insert(formats)
    .values({
      id: newId("fmt"),
      userId,
      name: name || "New format",
      sourceUrl: url ?? null,
      sourcePlatform: url ? detectPlatform(url) : assetId ? "upload" : "other",
      sourceAssetId: assetId ?? null,
      sourceMeta: notes ? { notes } : {},
      status: "analyzing",
    })
    .returning();
  await enqueue(FORMAT_JOB, { formatId: row!.id, nameGiven: !!name }, { userId, refType: "format", refId: row!.id, dedupeKey: `format:${row!.id}`, maxAttempts: 2 });
  emit(row!);
  return row!;
}

/** Re-run the analysis of an existing format (failed, or the user added notes). */
export async function reanalyzeFormat(id: string, userId: string): Promise<FormatRow> {
  const row = await ownedFormat(id, userId);
  const [updated] = await db.update(formats).set({ status: "analyzing", error: null, updatedAt: sql`now()` }).where(eq(formats.id, id)).returning();
  await enqueue(FORMAT_JOB, { formatId: id, nameGiven: true }, { userId, refType: "format", refId: id, dedupeKey: `format:${id}:${Date.now()}`, maxAttempts: 2 });
  emit(updated ?? row);
  return updated ?? row;
}

async function ownedFormat(id: string, userId: string): Promise<FormatRow> {
  const row = await loadFormat(id);
  if (!row || row.userId !== userId) throw notFound("Format");
  return row;
}

/** One format visible to the viewer (own, public, or a built-in `builtin:<slug>`). */
export async function getFormatDTO(id: string, viewerId: string | null): Promise<FormatDTO | null> {
  if (id.startsWith(BUILTIN_FORMAT_PREFIX)) {
    const lib = getLibraryFormat(id.slice(BUILTIN_FORMAT_PREFIX.length));
    return lib ? builtinDTO(lib) : null;
  }
  const row = await loadFormat(id);
  if (!row || (row.userId !== viewerId && !row.isPublic)) return null;
  return toFormatDTO(row, viewerId);
}

/** The user's formats (newest first) plus public ones from others; the first page leads with the built-in library. */
export async function listFormats(userId: string, q: { limit?: number; cursor?: Date | null } = {}): Promise<Paginated<FormatDTO>> {
  const page = await paginateByCreatedAt(q.limit ?? 30, q.cursor ?? null, (range) => {
    const where = and(
      or(eq(formats.userId, userId), eq(formats.isPublic, true)),
      range.before ? lt(formats.createdAt, range.before) : undefined,
      range.from ? gte(formats.createdAt, range.from) : undefined,
    );
    const query = db.select().from(formats).where(where).orderBy(desc(formats.createdAt), desc(formats.id));
    return range.limit === null ? query : query.limit(range.limit);
  });
  const items = page.items.map((r) => toFormatDTO(r, userId));
  return { items: q.cursor ? items : [...items, ...builtinFormats()], nextCursor: page.nextCursor };
}

export async function updateFormat(id: string, userId: string, patch: UpdateFormatInput): Promise<FormatRow> {
  const row = await ownedFormat(id, userId);
  if (row.status === "analyzing") throw new HttpError(409, "The format is still being analyzed", "format_analyzing");
  const set: Partial<FormatRow> = {};
  if (patch.name !== undefined) set.name = patch.name.trim();
  if (patch.description !== undefined) set.description = patch.description?.trim() || null;
  if (patch.isPublic !== undefined) set.isPublic = patch.isPublic;
  if (patch.spec) {
    if (!row.spec) throw badRequest("This format has no spec yet (analysis failed); re-analyze it first");
    const merged = formatSpecSchema.safeParse({ ...row.spec, ...patch.spec, ...(patch.name ? { name: patch.name.trim() } : {}) });
    if (!merged.success) throw badRequest(`Invalid format spec: ${merged.error.issues[0]?.path.join(".")} ${merged.error.issues[0]?.message}`, merged.error.issues);
    set.spec = normalizeFormatSpec(merged.data);
  } else if (patch.name && row.spec) {
    set.spec = { ...row.spec, name: patch.name.trim() };
  }
  const updated = await patchFormat(id, set);
  return updated ?? row;
}

export async function deleteFormat(id: string, userId: string): Promise<void> {
  await ownedFormat(id, userId);
  await db.delete(formats).where(eq(formats.id, id));
}

export interface ResolvedFormat {
  id: string;
  name: string;
  spec: FormatSpec;
}

/**
 * Resolve `formatId` (own / public row or `builtin:<slug>`) into a usable spec.
 * Returns null when it does not exist, is not visible, or has no spec yet.
 */
export async function resolveFormat(formatId: string | null | undefined, userId: string): Promise<ResolvedFormat | null> {
  if (!formatId) return null;
  if (formatId.startsWith(BUILTIN_FORMAT_PREFIX)) {
    const lib = getLibraryFormat(formatId.slice(BUILTIN_FORMAT_PREFIX.length));
    return lib ? { id: formatId, name: lib.name, spec: lib.spec } : null;
  }
  const row = await loadFormat(formatId);
  if (!row || !row.spec || (row.userId !== userId && !row.isPublic)) return null;
  return { id: row.id, name: row.name, spec: row.spec };
}

/** Same as resolveFormat but throws the right HTTP error (used when creating productions). */
export async function requireFormat(formatId: string, userId: string): Promise<ResolvedFormat> {
  if (!formatId.startsWith(BUILTIN_FORMAT_PREFIX)) {
    const row = await loadFormat(formatId);
    if (!row || (row.userId !== userId && !row.isPublic)) throw notFound("Format");
    if (row.status === "analyzing") throw new HttpError(409, "The format is still being analyzed", "format_analyzing");
    if (!row.spec) throw new HttpError(409, row.error ? `The format could not be analyzed: ${row.error}` : "The format has no spec", "format_not_ready");
  }
  const resolved = await resolveFormat(formatId, userId);
  if (!resolved) throw notFound("Format");
  return resolved;
}

export async function incrementFormatUses(formatId: string): Promise<void> {
  if (formatId.startsWith(BUILTIN_FORMAT_PREFIX)) return;
  await db.update(formats).set({ usesCount: sql`${formats.usesCount} + 1` }).where(eq(formats.id, formatId));
}

export { applyFormatToSettings } from "./apply";
