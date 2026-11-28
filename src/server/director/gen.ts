import "server-only";
/**
 * Director <-> generation plumbing. Every generation goes through createGeneration
 * (normal billing, `productionId` / `shotId` attribution) with an idempotency key so a
 * crashed / retried job never starts the same work twice. The generation's worker job is
 * linked as a child of the waiting director job so it is woken the moment the output lands.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/server/db";
import { jobs, type ProductionRow } from "@/server/db/schema";
import { createGeneration, estimateGenerationCost, getGenerationsStatus } from "@/server/generation";
import type { JobContext } from "@/server/jobs";
import type { GenerationParams, InputRef, TaskKind } from "@/lib/types/generation";
import { computeSpentCredits } from "./store";

export class BudgetExceededError extends Error {
  constructor(
    public spent: number,
    public budget: number,
  ) {
    super(`The production budget is used up (${spent} of ${budget} credits)`);
    this.name = "BudgetExceededError";
  }
}

export interface DirectorGenRequest {
  kind: TaskKind;
  modelId: string;
  params: GenerationParams;
  inputs?: InputRef[];
  /** Stable key within the production (e.g. `<shotId>:clip:2:kling-4`). */
  key: string;
  shotId?: string;
  priority?: number;
}

/** Start (or find, on replay) a generation for the production. Returns the generation id. */
export async function startGeneration(
  ctx: Pick<JobContext, "job">,
  prod: Pick<ProductionRow, "id" | "userId" | "budgetCredits">,
  req: DirectorGenRequest,
): Promise<string> {
  if (prod.budgetCredits !== null && prod.budgetCredits !== undefined) {
    const spent = await computeSpentCredits(prod.id);
    const est = await estimateGenerationCost(prod.userId, { kind: req.kind, modelId: req.modelId, params: req.params }).catch(() => ({ credits: 0 }));
    if (spent + est.credits > prod.budgetCredits && est.credits > 0) throw new BudgetExceededError(spent, prod.budgetCredits);
  }
  const idempotencyKey = `dir:${prod.id}:${req.key}`.slice(0, 200);
  const row = await createGeneration(
    prod.userId,
    { kind: req.kind, modelId: req.modelId, params: req.params, inputs: req.inputs ?? [], idempotencyKey },
    { productionId: prod.id, shotId: req.shotId, priority: req.priority ?? 5 },
  );
  // Wake this director job when the generation finishes (worker wakes waiting parents).
  await db
    .update(jobs)
    .set({ parentJobId: ctx.job.id })
    .where(and(eq(jobs.refType, "generation"), eq(jobs.refId, row.id), isNull(jobs.parentJobId)))
    .catch(() => undefined);
  return row.id;
}

export type GenOutcome = { state: "pending"; progress: number } | { state: "succeeded"; assetIds: string[] } | { state: "failed"; error: string };

export async function generationOutcomes(ids: string[]): Promise<Map<string, GenOutcome>> {
  const rows = await getGenerationsStatus(ids);
  const map = new Map<string, GenOutcome>();
  for (const r of rows) {
    if (r.status === "succeeded") {
      map.set(r.id, r.outputAssetIds.length ? { state: "succeeded", assetIds: r.outputAssetIds } : { state: "failed", error: "The generation produced no output" });
    } else if (r.status === "failed" || r.status === "canceled") {
      map.set(r.id, { state: "failed", error: r.error ?? `Generation ${r.status}` });
    } else map.set(r.id, { state: "pending", progress: r.progress });
  }
  for (const id of ids) if (!map.has(id)) map.set(id, { state: "failed", error: "Generation not found" });
  return map;
}
