import "server-only";
/** Speech-to-text for reference clips through the normal generation pipeline (billing, BYOK, mock). */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/server/db";
import { jobs, type AssetRow } from "@/server/db/schema";
import { createGeneration, getGenerationsStatus } from "@/server/generation";
import { rankModels } from "@/server/director/routing";
import type { JobContext } from "@/server/jobs";

export type GenOutcome = { state: "pending" } | { state: "succeeded"; assetIds: string[] } | { state: "failed"; error: string };

/** Start a speech-to-text generation with the best available model; null when none can run. */
export async function startTranscription(ctx: Pick<JobContext, "job">, userId: string, asset: AssetRow, formatId: string): Promise<string | null> {
  const [choice] = await rankModels(userId, { kinds: ["speech-to-text"], tier: "standard" });
  if (!choice) return null;
  const row = await createGeneration(userId, {
    kind: "speech-to-text",
    modelId: choice.model.id,
    params: {},
    inputs: [{ role: asset.kind === "audio" ? "source_audio" : "source_video", assetId: asset.id }],
    idempotencyKey: `fmt:${formatId}:stt`,
  });
  // Wake the analyze job as soon as the transcript lands.
  await db
    .update(jobs)
    .set({ parentJobId: ctx.job.id })
    .where(and(eq(jobs.refType, "generation"), eq(jobs.refId, row.id), isNull(jobs.parentJobId)))
    .catch(() => undefined);
  return row.id;
}

export async function generationOutcomes(ids: string[]): Promise<Map<string, GenOutcome>> {
  const rows = await getGenerationsStatus(ids);
  const map = new Map<string, GenOutcome>();
  for (const r of rows) {
    if (r.status === "succeeded") map.set(r.id, r.outputAssetIds.length ? { state: "succeeded", assetIds: r.outputAssetIds } : { state: "failed", error: "no output" });
    else if (r.status === "failed" || r.status === "canceled") map.set(r.id, { state: "failed", error: r.error ?? r.status });
    else map.set(r.id, { state: "pending" });
  }
  for (const id of ids) if (!map.has(id)) map.set(id, { state: "failed", error: "generation not found" });
  return map;
}
