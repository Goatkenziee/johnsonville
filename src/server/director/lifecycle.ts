import "server-only";
/**
 * Shared Director lifecycle helpers: job type names, (re)starting the per-production tick
 * job, pausing on credit / budget exhaustion.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { jobs, type ProductionRow } from "@/server/db/schema";
import { InsufficientCreditsError } from "@/server/credits";
import { enqueue, wakeJob } from "@/server/jobs";
import { BudgetExceededError } from "./gen";
import { addMessage, jobByDedupeKey, loadProduction, setProductionStatus } from "./store";

export const JOB = {
  tick: "director.tick",
  bible: "director.bible",
  cast: "director.cast",
  script: "director.script",
  shot: "director.shot",
  music: "director.music",
  edit: "director.edit",
  publish: "director.publish",
  replan: "director.replan",
} as const;

export const tickKey = (productionId: string) => `director:${productionId}`;

/** Ensure the production's tick job exists and runs now (revives a finished one). */
export async function kickTick(productionId: string, userId: string): Promise<void> {
  const key = tickKey(productionId);
  const existing = await jobByDedupeKey(key);
  if (!existing) {
    await enqueue(JOB.tick, { productionId }, { userId, refType: "production", refId: productionId, dedupeKey: key, maxAttempts: 5, priority: 10 });
    return;
  }
  if (existing.status === "queued" || existing.status === "waiting") {
    await wakeJob(existing.id);
    return;
  }
  if (existing.status === "running") return; // it re-reads state on its next run
  // Finished (succeeded / failed / canceled): revive the same row so the dedupe key holds.
  await db
    .update(jobs)
    .set({ status: "queued", attempts: 0, error: null, runAt: sql`now()`, finishedAt: null, lockedBy: null, lockedUntil: null, updatedAt: sql`now()` })
    .where(eq(jobs.id, existing.id));
  await wakeJob(existing.id);
}

export function isFundingError(err: unknown): err is InsufficientCreditsError | BudgetExceededError {
  return err instanceof InsufficientCreditsError || err instanceof BudgetExceededError;
}

/** Pause the production because credits / budget ran out; tells the user how to continue. */
export async function pauseForFunding(prod: Pick<ProductionRow, "id" | "userId">, err: InsufficientCreditsError | BudgetExceededError): Promise<void> {
  const current = await loadProduction(prod.id);
  if (!current || current.status === "paused" || current.status === "stopped" || current.status === "completed") return;
  const budget = err instanceof BudgetExceededError;
  const message = budget
    ? `Paused: the production budget is used up (${err.spent} of ${err.budget} credits). Raise the budget in settings and resume to continue.`
    : `Paused: not enough credits (${err.required} needed, ${err.balance} available). Top up your wallet and resume to continue.`;
  await setProductionStatus(prod.id, "paused", message, { lastError: message });
  await addMessage(prod, { kind: "error", content: message, data: { reason: budget ? "budget" : "credits" } });
}
