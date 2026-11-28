import "server-only";
import { EventEmitter } from "node:events";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { jobs, type JobRow } from "@/server/db/schema";
import { newId } from "@/lib/ids";
import type { EnqueueOptions } from "./types";

/** Local wake-up signal so an embedded worker picks up new jobs immediately. */
const g = globalThis as unknown as { __everreelJobSignal?: EventEmitter };
export function jobSignal(): EventEmitter {
  if (!g.__everreelJobSignal) {
    g.__everreelJobSignal = new EventEmitter();
    g.__everreelJobSignal.setMaxListeners(100);
  }
  return g.__everreelJobSignal;
}

export async function enqueue(
  type: string,
  payload: Record<string, unknown>,
  opts: EnqueueOptions = {},
): Promise<JobRow> {
  const runAt = opts.runAt ?? (opts.delayMs ? new Date(Date.now() + opts.delayMs) : new Date());
  const values = {
    id: newId("job"),
    type,
    payload,
    priority: opts.priority ?? 0,
    maxAttempts: opts.maxAttempts ?? 3,
    runAt,
    userId: opts.userId ?? null,
    parentJobId: opts.parentJobId ?? null,
    refType: opts.refType ?? null,
    refId: opts.refId ?? null,
    dedupeKey: opts.dedupeKey ?? null,
  };
  if (opts.dedupeKey) {
    const inserted = await db
      .insert(jobs)
      .values(values)
      .onConflictDoNothing({ target: jobs.dedupeKey })
      .returning();
    if (inserted[0]) {
      jobSignal().emit("enqueued", inserted[0].type);
      return inserted[0];
    }
    const existing = await db.select().from(jobs).where(eq(jobs.dedupeKey, opts.dedupeKey)).limit(1);
    return existing[0]!;
  }
  const [row] = await db.insert(jobs).values(values).returning();
  jobSignal().emit("enqueued", row!.type);
  return row!;
}

export async function getJob(id: string): Promise<JobRow | null> {
  const [row] = await db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
  return row ?? null;
}

/** Make a waiting/queued job runnable now (e.g. provider webhook arrived). */
export async function wakeJob(id: string): Promise<void> {
  await db
    .update(jobs)
    .set({ runAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(jobs.id, id), inArray(jobs.status, ["queued", "waiting"])));
  jobSignal().emit("enqueued", "wake");
}

export async function wakeJobsByRef(refType: string, refId: string): Promise<void> {
  await db
    .update(jobs)
    .set({ runAt: sql`now()`, updatedAt: sql`now()` })
    .where(
      and(eq(jobs.refType, refType), eq(jobs.refId, refId), inArray(jobs.status, ["queued", "waiting"])),
    );
  jobSignal().emit("enqueued", "wake");
}

/** Cancel queued/waiting jobs (running ones observe status on their next run/heartbeat). */
export async function cancelJob(id: string): Promise<void> {
  await db
    .update(jobs)
    .set({ status: "canceled", finishedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(jobs.id, id), inArray(jobs.status, ["queued", "waiting", "running"])));
}

export async function cancelJobsByRef(refType: string, refId: string): Promise<void> {
  await db
    .update(jobs)
    .set({ status: "canceled", finishedAt: sql`now()`, updatedAt: sql`now()` })
    .where(
      and(
        eq(jobs.refType, refType),
        eq(jobs.refId, refId),
        inArray(jobs.status, ["queued", "waiting", "running"]),
      ),
    );
}

/** Status of child jobs, for handlers that fan out and wait. */
export async function childJobSummary(parentJobId: string): Promise<{
  total: number;
  pending: number;
  succeeded: number;
  failed: number;
  rows: Pick<JobRow, "id" | "type" | "status" | "result" | "error" | "refId">[];
}> {
  const rows = await db
    .select({
      id: jobs.id,
      type: jobs.type,
      status: jobs.status,
      result: jobs.result,
      error: jobs.error,
      refId: jobs.refId,
    })
    .from(jobs)
    .where(eq(jobs.parentJobId, parentJobId));
  let pending = 0;
  let succeeded = 0;
  let failed = 0;
  for (const r of rows) {
    if (r.status === "succeeded") succeeded++;
    else if (r.status === "failed" || r.status === "canceled") failed++;
    else pending++;
  }
  return { total: rows.length, pending, succeeded, failed, rows };
}
