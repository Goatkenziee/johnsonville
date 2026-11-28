import "server-only";
/** Job handlers: generation. See ../handlers/index.ts and src/server/generation/run.ts. */
import { defineJob } from "@/server/jobs/registry";
import { GENERATION_JOB, onGenerationFinalFailure, runGenerationJob, type GenerationJobPayload } from "@/server/generation/run";

defineJob<GenerationJobPayload>({
  type: GENERATION_JOB,
  handler: runGenerationJob,
  onFinalFailure: onGenerationFinalFailure,
  // One run = a submit, one poll or an ingest (large downloads); never hours.
  timeoutMs: 20 * 60_000,
  // Provider hiccups: 3 s, 9 s, 27 s ... (the job's maxAttempts bounds the total).
  retryDelayMs: (attempt) => Math.min(120_000, 3_000 * 3 ** (attempt - 1)),
});
