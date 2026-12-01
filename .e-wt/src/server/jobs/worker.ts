import "server-only";
import os from "node:os";
import { and, asc, desc, eq, inArray, lt, lte, or, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { jobs, type JobRow } from "@/server/db/schema";
import { env } from "@/server/env";
import { enqueue, jobSignal } from "./queue";
import { getJobDefinition, registeredJobTypes } from "./registry";
import type { JobContext, JobDefinition, JobOutcome } from "./types";

const DEFAULT_LOCK_MS = 5 * 60_000;
const DEFAULT_TIMEOUT_MS = 15 * 60_000;

function defaultRetryDelay(attempt: number): number {
  return Math.min(5_000 * 4 ** (attempt - 1), 10 * 60_000);
}

export interface WorkerOptions {
  concurrency?: number;
  heavyConcurrency?: number;
  /** Restrict to these job types (default: all registered). */
  types?: string[];
  idleIntervalMs?: number;
}

export interface WorkerHandle {
  id: string;
  stop(timeoutMs?: number): Promise<void>;
  running(): number;
}

type Running = { job: JobRow; def: JobDefinition<Record<string, unknown>>; abort: AbortController };

export function startWorker(opts: WorkerOptions = {}): WorkerHandle {
  const id = `${os.hostname()}:${process.pid}:${Math.random().toString(36).slice(2, 6)}`;
  const concurrency = opts.concurrency ?? env.WORKER_CONCURRENCY;
  const heavyConcurrency = opts.heavyConcurrency ?? env.RENDER_CONCURRENCY;
  const idleMs = opts.idleIntervalMs ?? 1_500;
  const running = new Map<string, Running>();
  let stopping = false;
  let wake: (() => void) | null = null;

  const onSignal = () => wake?.();
  jobSignal().on("enqueued", onSignal);

  function countByType(type: string): number {
    let n = 0;
    for (const r of running.values()) if (r.job.type === type) n++;
    return n;
  }
  function heavyCount(): number {
    let n = 0;
    for (const r of running.values()) if (r.def.heavy) n++;
    return n;
  }

  function claimableTypes(): string[] {
    const types = opts.types ?? registeredJobTypes();
    return types.filter((t) => {
      const def = getJobDefinition(t);
      if (!def) return false;
      if (def.concurrency && countByType(t) >= def.concurrency) return false;
      if (def.heavy && heavyCount() >= heavyConcurrency) return false;
      return true;
    });
  }

  async function claim(limit: number): Promise<JobRow[]> {
    const types = claimableTypes();
    if (!types.length || limit <= 0) return [];
    return db.transaction(async (tx) => {
      const candidates = await tx
        .select({ id: jobs.id, type: jobs.type })
        .from(jobs)
        .where(
          and(
            inArray(jobs.type, types),
            or(
              and(inArray(jobs.status, ["queued", "waiting"]), lte(jobs.runAt, sql`now()`)),
              and(eq(jobs.status, "running"), lt(jobs.lockedUntil, sql`now()`)),
            ),
          ),
        )
        .orderBy(desc(jobs.priority), asc(jobs.runAt))
        .limit(limit)
        .for("update", { skipLocked: true });
      if (!candidates.length) return [];
      // Respect per-type / heavy limits within this batch.
      const picked: string[] = [];
      const perType = new Map<string, number>();
      let heavy = heavyCount();
      for (const c of candidates) {
        const def = getJobDefinition(c.type)!;
        const n = (perType.get(c.type) ?? countByType(c.type)) + 1;
        if (def.concurrency && n > def.concurrency) continue;
        if (def.heavy && heavy + 1 > heavyConcurrency) continue;
        if (def.heavy) heavy++;
        perType.set(c.type, n);
        picked.push(c.id);
      }
      if (!picked.length) return [];
      return tx
        .update(jobs)
        .set({
          status: "running",
          lockedBy: id,
          lockedUntil: sql`now() + interval '${sql.raw(String(Math.ceil(DEFAULT_LOCK_MS / 1000)))} seconds'`,
          runs: sql`${jobs.runs} + 1`,
          updatedAt: sql`now()`,
        })
        .where(inArray(jobs.id, picked))
        .returning();
    });
  }

  async function finish(job: JobRow, def: JobDefinition<Record<string, unknown>>, outcome: JobOutcome, ctx: JobContext) {
    // A job canceled while running must not be resurrected.
    const [current] = await db.select({ status: jobs.status }).from(jobs).where(eq(jobs.id, job.id)).limit(1);
    if (!current || current.status === "canceled") return;

    if (outcome.status === "done") {
      await db
        .update(jobs)
        .set({
          status: "succeeded",
          result: (outcome.result ?? null) as never,
          progress: 1,
          lockedBy: null,
          lockedUntil: null,
          finishedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(eq(jobs.id, job.id));
      if (job.parentJobId) wakeParent(job.parentJobId);
      return;
    }
    if (outcome.status === "wait") {
      await db
        .update(jobs)
        .set({
          status: "waiting",
          state: (outcome.state ?? ctx.state) as never,
          progress: outcome.progress ?? job.progress,
          runAt: new Date(Date.now() + Math.max(250, outcome.delayMs)),
          lockedBy: null,
          lockedUntil: null,
          updatedAt: sql`now()`,
        })
        .where(eq(jobs.id, job.id));
      return;
    }
    // fail
    const attempts = job.attempts + 1;
    const retry = outcome.retryable !== false && attempts < job.maxAttempts;
    if (retry) {
      const delay = (def.retryDelayMs ?? defaultRetryDelay)(attempts);
      await db
        .update(jobs)
        .set({
          status: "queued",
          attempts,
          error: outcome.error,
          runAt: new Date(Date.now() + delay),
          lockedBy: null,
          lockedUntil: null,
          updatedAt: sql`now()`,
        })
        .where(eq(jobs.id, job.id));
      return;
    }
    await db
      .update(jobs)
      .set({
        status: "failed",
        attempts,
        error: outcome.error,
        lockedBy: null,
        lockedUntil: null,
        finishedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(jobs.id, job.id));
    if (def.onFinalFailure) {
      try {
        await def.onFinalFailure(ctx, outcome.error);
      } catch (err) {
        console.error(`[worker] onFinalFailure for ${job.type} ${job.id} threw`, err);
      }
    }
    if (job.parentJobId) wakeParent(job.parentJobId);
  }

  function wakeParent(parentId: string) {
    db.update(jobs)
      .set({ runAt: sql`now()`, updatedAt: sql`now()` })
      .where(and(eq(jobs.id, parentId), eq(jobs.status, "waiting")))
      .then(() => jobSignal().emit("enqueued", "parent"))
      .catch((err) => console.error("[worker] wakeParent failed", err));
  }

  async function run(job: JobRow) {
    const def = getJobDefinition(job.type);
    if (!def) {
      await db
        .update(jobs)
        .set({ status: "failed", error: `No handler registered for job type ${job.type}`, finishedAt: sql`now()` })
        .where(eq(jobs.id, job.id));
      return;
    }
    const abort = new AbortController();
    running.set(job.id, { job, def, abort });
    const lockMs = def.lockMs ?? DEFAULT_LOCK_MS;
    const timeoutMs = def.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timeout = setTimeout(() => abort.abort(new Error(`Job timed out after ${timeoutMs}ms`)), timeoutMs);
    const heartbeat = setInterval(async () => {
      try {
        const [row] = await db
          .update(jobs)
          .set({ lockedUntil: new Date(Date.now() + lockMs), updatedAt: sql`now()` })
          .where(and(eq(jobs.id, job.id), eq(jobs.lockedBy, id)))
          .returning({ status: jobs.status });
        if (!row || row.status === "canceled") abort.abort(new Error("Job canceled"));
      } catch (err) {
        console.error("[worker] heartbeat failed", err);
      }
    }, Math.max(5_000, Math.floor(lockMs / 3)));

    let state: Record<string, unknown> = (job.state as Record<string, unknown>) ?? {};
    const ctx: JobContext = {
      job,
      payload: job.payload,
      get state() {
        return state;
      },
      workerId: id,
      signal: abort.signal,
      async setProgress(progress: number) {
        await db.update(jobs).set({ progress, updatedAt: sql`now()` }).where(eq(jobs.id, job.id));
      },
      async saveState(next: Record<string, unknown>) {
        state = next;
        await db.update(jobs).set({ state: next as never, updatedAt: sql`now()` }).where(eq(jobs.id, job.id));
      },
      enqueueChild(type, payload, o = {}) {
        return enqueue(type, payload, { userId: job.userId, ...o, parentJobId: job.id });
      },
      log(message: string, data?: unknown) {
        if (data !== undefined) console.log(`[job ${job.type} ${job.id}] ${message}`, data);
        else console.log(`[job ${job.type} ${job.id}] ${message}`);
      },
    };

    let outcome: JobOutcome;
    try {
      outcome = await def.handler(ctx);
      if (outcome.status === "wait" && outcome.state) state = outcome.state;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      outcome = { status: "fail", error: message };
      if (!abort.signal.aborted) console.error(`[worker] ${job.type} ${job.id} threw`, err);
    } finally {
      clearTimeout(timeout);
      clearInterval(heartbeat);
    }
    try {
      if (stopping && abort.signal.aborted) {
        // Shutdown interrupted the run: release it so another worker resumes immediately.
        await db
          .update(jobs)
          .set({ status: "queued", lockedBy: null, lockedUntil: null, runAt: sql`now()` })
          .where(and(eq(jobs.id, job.id), eq(jobs.lockedBy, id)));
      } else {
        await finish(job, def, outcome, ctx);
      }
    } catch (err) {
      console.error(`[worker] failed to persist outcome for ${job.id}`, err);
    } finally {
      running.delete(job.id);
      wake?.();
    }
  }

  async function loop() {
    while (!stopping) {
      let claimed: JobRow[] = [];
      try {
        const free = concurrency - running.size;
        if (free > 0) claimed = await claim(free);
      } catch (err) {
        console.error("[worker] claim failed", err);
      }
      for (const job of claimed) void run(job);
      if (stopping) break;
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, claimed.length ? 50 : idleMs);
        wake = () => {
          clearTimeout(t);
          wake = null;
          resolve();
        };
      });
    }
  }

  const loopPromise = loop();

  return {
    id,
    running: () => running.size,
    async stop(timeoutMs = 30_000) {
      stopping = true;
      jobSignal().off("enqueued", onSignal);
      wake?.();
      await loopPromise;
      const deadline = Date.now() + timeoutMs;
      while (running.size && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 200));
      }
      for (const r of running.values()) r.abort.abort(new Error("Worker shutting down"));
      const wait = Date.now() + 5_000;
      while (running.size && Date.now() < wait) await new Promise((r) => setTimeout(r, 100));
    },
  };
}
