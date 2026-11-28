import type { JobRow } from "@/server/db/schema";

export type JobOutcome =
  /** Finished successfully. */
  | { status: "done"; result?: unknown }
  /**
   * Not finished; release the worker slot and run this handler again after `delayMs`
   * with the persisted `state` (used to poll provider jobs, wait on child jobs, etc.).
   */
  | { status: "wait"; delayMs: number; state?: Record<string, unknown>; progress?: number }
  /** Failed. Retried with backoff while attempts < maxAttempts unless retryable is false. */
  | { status: "fail"; error: string; retryable?: boolean };

export interface EnqueueOptions {
  runAt?: Date;
  delayMs?: number;
  priority?: number;
  maxAttempts?: number;
  userId?: string | null;
  parentJobId?: string | null;
  refType?: string;
  refId?: string;
  /** Unique key: enqueueing the same key twice returns the existing job. */
  dedupeKey?: string;
}

export interface JobContext<P = Record<string, unknown>> {
  job: JobRow;
  payload: P;
  /** State persisted from the previous run of this job ({} on first run). */
  state: Record<string, unknown>;
  workerId: string;
  /** Aborted when the job is canceled, times out, or the worker shuts down. */
  signal: AbortSignal;
  setProgress(progress: number): Promise<void>;
  /** Persist state mid-run (survives crashes). */
  saveState(state: Record<string, unknown>): Promise<void>;
  /** Enqueue a child job linked to this one. */
  enqueueChild(type: string, payload: Record<string, unknown>, opts?: EnqueueOptions): Promise<JobRow>;
  log(message: string, data?: unknown): void;
}

export type JobHandler<P = Record<string, unknown>> = (ctx: JobContext<P>) => Promise<JobOutcome>;

export interface JobDefinition<P = Record<string, unknown>> {
  type: string;
  handler: JobHandler<P>;
  /** Max simultaneous runs of this type per worker process. */
  concurrency?: number;
  /** CPU-heavy (ffmpeg); also limited by RENDER_CONCURRENCY across heavy types. */
  heavy?: boolean;
  /** Abort a single run after this long (default 15 min). */
  timeoutMs?: number;
  /** Lock duration; renewed by heartbeat while running (default 5 min). */
  lockMs?: number;
  /** Backoff before retry attempt n (1-based). Default: 5s * 4^(n-1), max 10 min. */
  retryDelayMs?: (attempt: number) => number;
  /** Called once when the job fails permanently (for cleanup: refunds, status updates). */
  onFinalFailure?: (ctx: JobContext<P>, error: string) => Promise<void>;
}
