import "server-only";
/**
 * Job handlers owned by the platform package:
 *  - `maintenance.sweep`  hourly housekeeping (self-rescheduling via `wait`)
 *  - `character.sheet`    stores a finished character-sheet generation (src/server/characters)
 *
 * Boot calls `ensureMaintenanceScheduled()` once per process; it is idempotent (dedupe key).
 */
import fsp from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray, isNull, lt, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/server/db";
import { generations, jobs } from "@/server/db/schema";
import { refundRef } from "@/server/credits";
import { env } from "@/server/env";
import { publish } from "@/server/events/bus";
import { cancelJobsByRef, enqueue } from "@/server/jobs/queue";
import { defineJob } from "@/server/jobs/registry";
import { storage } from "@/server/storage";
import "@/server/characters/sheet-job";

export const MAINTENANCE_JOB = "maintenance.sweep";
const DEDUPE_KEY = "maintenance:sweep";

const HOUR = 60 * 60_000;
const SWEEP_INTERVAL_MS = HOUR;
const TMP_MAX_AGE_MS = 24 * HOUR;
const JOB_RETENTION_MS = 14 * 24 * HOUR;
const STUCK_GENERATION_MS = 2 * HOUR;

export interface SweepReport {
  tmpFilesDeleted: number;
  jobsPruned: number;
  generationsFailed: number;
}

/** Delete files under the `tmp/` storage prefix older than a day (local driver). */
async function sweepTmp(now: number): Promise<number> {
  if (storage().name !== "local") {
    // S3/R2: use a bucket lifecycle rule on the `tmp/` prefix (object listing by age isn't exposed by the driver).
    return 0;
  }
  const root = path.resolve(env.DATA_DIR, "storage", "tmp");
  let deleted = 0;
  const walk = async (dir: string): Promise<void> => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return; // no tmp dir yet
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full);
        await fsp.rmdir(full).catch(() => {}); // only succeeds when empty
      } else {
        const st = await fsp.stat(full).catch(() => null);
        if (st && now - st.mtimeMs > TMP_MAX_AGE_MS) {
          await fsp.rm(full, { force: true });
          if (!e.name.endsWith(".meta.json")) deleted++;
        }
      }
    }
  };
  await walk(root);
  return deleted;
}

/** Delete finished jobs older than the retention window whose parent is finished too (or absent). */
async function pruneJobs(now: number): Promise<number> {
  const parent = alias(jobs, "parent_job");
  const cutoff = new Date(now - JOB_RETENTION_MS);
  const deleted = await db
    .delete(jobs)
    .where(
      and(
        inArray(jobs.status, ["succeeded", "failed", "canceled"]),
        lt(jobs.finishedAt, cutoff),
        // Never pull finished children out from under a parent that is still waiting on them.
        notExists(
          db
            .select({ one: sql`1` })
            .from(parent)
            .where(and(eq(parent.id, jobs.parentJobId), inArray(parent.status, ["queued", "running", "waiting"]))),
        ),
      ),
    )
    .returning({ id: jobs.id });
  return deleted.length;
}

/** Generations stuck in `running` for over 2 h: fail them, stop their jobs, refund. */
async function failStuckGenerations(now: number): Promise<number> {
  const cutoff = new Date(now - STUCK_GENERATION_MS);
  const stuck = await db
    .update(generations)
    .set({
      status: "failed",
      error: "Timed out: the provider did not finish within 2 hours. Credits were refunded.",
      completedAt: new Date(now),
    })
    .where(
      and(
        eq(generations.status, "running"),
        or(lt(generations.startedAt, cutoff), and(isNull(generations.startedAt), lt(generations.createdAt, cutoff))),
      ),
    )
    .returning({ id: generations.id, userId: generations.userId });
  for (const g of stuck) {
    try {
      await cancelJobsByRef("generation", g.id);
      await refundRef(g.userId, "generation", g.id, "Refund: generation timed out");
    } catch (err) {
      console.error(`[maintenance] cleanup of stuck generation ${g.id} failed`, err);
    }
    publish({ type: "generation.updated", userId: g.userId, id: g.id, data: { status: "failed" } });
  }
  return stuck.length;
}

export async function runMaintenanceSweep(now = Date.now()): Promise<SweepReport> {
  const report: SweepReport = { tmpFilesDeleted: 0, jobsPruned: 0, generationsFailed: 0 };
  // Each step is independent: one failing must not block the others.
  const steps: Array<[keyof SweepReport, () => Promise<number>]> = [
    ["tmpFilesDeleted", () => sweepTmp(now)],
    ["jobsPruned", () => pruneJobs(now)],
    ["generationsFailed", () => failStuckGenerations(now)],
  ];
  for (const [key, step] of steps) {
    try {
      report[key] = await step();
    } catch (err) {
      console.error(`[maintenance] ${key} step failed`, err);
    }
  }
  return report;
}

defineJob({
  type: MAINTENANCE_JOB,
  timeoutMs: 10 * 60_000,
  retryDelayMs: () => 5 * 60_000,
  handler: async ({ log, state }) => {
    const report = await runMaintenanceSweep();
    if (report.tmpFilesDeleted || report.jobsPruned || report.generationsFailed) log("sweep", report);
    const runs = Number(state.runs ?? 0) + 1;
    // Re-entrant: sleep an hour without holding a worker slot, forever.
    return { status: "wait", delayMs: SWEEP_INTERVAL_MS, state: { runs, last: { ...report, at: new Date().toISOString() } } };
  },
});

/**
 * Make sure exactly one sweep job exists (dedupe key). If an earlier one ended (failed
 * permanently or was canceled by an admin), it is revived. Called from boot().
 */
export async function ensureMaintenanceScheduled(): Promise<void> {
  const job = await enqueue(MAINTENANCE_JOB, {}, { dedupeKey: DEDUPE_KEY, delayMs: 60_000, maxAttempts: 5 });
  if (job.status === "failed" || job.status === "canceled" || job.status === "succeeded") {
    await db
      .update(jobs)
      .set({ status: "queued", attempts: 0, error: null, finishedAt: null, runAt: new Date(Date.now() + 60_000), updatedAt: sql`now()` })
      .where(eq(jobs.id, job.id));
  }
}
