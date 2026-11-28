/**
 * Job handlers (owner: WP5 editor-render-stream):
 *   render.timeline  timeline snapshot -> video asset (+ subtitle sidecars); drives `renders`
 *   stream.publish   episode video -> appended to the production's live HLS channel
 *   stream.end       finish the channel (#EXT-X-ENDLIST)
 */
import "server-only";
import { eq, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { db } from "@/server/db";
import { jobs, renders, type RenderRow } from "@/server/db/schema";
import {
  RENDER_JOB,
  RenderInputError,
  endStream,
  getRenderById,
  getTimelineById,
  publishRender,
  publishToStream,
  type RenderJobPayload,
} from "@/server/editor";
import { renderTimelineInternal } from "@/server/editor/render";
import { HttpError } from "@/server/http";
import { defineJob, type JobContext } from "@/server/jobs";

const PROGRESS_INTERVAL_MS = 1_000;

/** Throttled, serialized progress writes (renders row + job row + realtime event). */
function progressReporter(ctx: JobContext<RenderJobPayload>, render: RenderRow) {
  let lastAt = 0;
  let lastValue = 0;
  let chain: Promise<void> = Promise.resolve();
  const write = (value: number) => {
    chain = chain
      .then(async () => {
        await db.update(renders).set({ progress: value }).where(eq(renders.id, render.id));
        await ctx.setProgress(value);
        publishRender({ ...render, status: "running", progress: value, error: null });
      })
      .catch((err) => ctx.log("progress update failed", err));
  };
  return {
    report(fraction: number) {
      const value = Math.round(Math.min(0.99, Math.max(0, fraction)) * 1000) / 1000;
      const now = Date.now();
      if (value <= lastValue) return;
      if (now - lastAt < PROGRESS_INTERVAL_MS && value - lastValue < 0.05) return;
      lastAt = now;
      lastValue = value;
      write(value);
    },
    flush: () => chain,
  };
}

async function jobStatus(jobId: string): Promise<string | null> {
  const [row] = await db.select({ status: jobs.status }).from(jobs).where(eq(jobs.id, jobId)).limit(1);
  return row?.status ?? null;
}

async function setRender(id: string, values: PgUpdateSetSource<typeof renders>): Promise<void> {
  const [row] = await db.update(renders).set(values).where(eq(renders.id, id)).returning();
  if (row) publishRender(row);
}

defineJob<RenderJobPayload>({
  type: RENDER_JOB,
  heavy: true,
  timeoutMs: 4 * 3600_000,
  async handler(ctx) {
    const { renderId } = ctx.payload;
    const render = await getRenderById(renderId);
    if (!render) return { status: "fail", error: `Render ${renderId} not found`, retryable: false };
    if (render.status === "succeeded" || render.status === "canceled") {
      return { status: "done", result: { renderId, status: render.status, outputAssetId: render.outputAssetId } };
    }

    let timeline = ctx.payload.timeline;
    let title = ctx.payload.title;
    if (!timeline) {
      // Enqueued without a snapshot (just a renderId): render the timeline as it is now.
      const current = await getTimelineById(render.timelineId);
      if (!current) {
        await setRender(renderId, { status: "failed", error: "The timeline was deleted", completedAt: sql`now()` });
        return { status: "fail", error: "Timeline not found", retryable: false };
      }
      timeline = current.data;
      title ??= current.name;
    }

    await setRender(renderId, { status: "running", progress: 0, error: null, startedAt: sql`now()`, completedAt: null });
    const reporter = progressReporter(ctx, render);
    try {
      const out = await renderTimelineInternal(
        {
          userId: render.userId,
          timeline,
          settings: render.settings,
          productionId: render.productionId ?? undefined,
          episodeId: render.episodeId ?? undefined,
          title,
          signal: ctx.signal,
          onProgress: reporter.report,
          renderId,
          timelineId: render.timelineId,
        },
        { log: (m) => ctx.log(m) },
      );
      await reporter.flush();
      await setRender(renderId, {
        status: "succeeded",
        progress: 1,
        outputAssetId: out.outputAssetId,
        subtitleAssetId: out.subtitleAssetId,
        error: null,
        completedAt: sql`now()`,
      });
      return { status: "done", result: { renderId, ...out } };
    } catch (err) {
      await reporter.flush();
      let message = err instanceof Error ? err.message : String(err);
      if (ctx.signal.aborted) {
        const reason = ctx.signal.reason instanceof Error ? ctx.signal.reason.message : String(ctx.signal.reason ?? "");
        if ((await jobStatus(ctx.job.id)) === "canceled") {
          await setRender(renderId, { status: "canceled", error: null, completedAt: sql`now()` });
          return { status: "fail", error: "Render canceled", retryable: false };
        }
        if (/shutting down/i.test(reason)) {
          // The worker re-queues the job; it resumes from scratch on the next worker.
          await setRender(renderId, { status: "queued", progress: 0 });
          throw err;
        }
        // Timed out (or aborted for another reason): report why, not a generic "canceled".
        if (reason) message = reason;
      }
      if (err instanceof RenderInputError) return { status: "fail", error: message, retryable: false };
      if (ctx.job.attempts + 1 < ctx.job.maxAttempts) {
        await setRender(renderId, { status: "queued", progress: 0, error: `${message} (retrying)` });
      }
      return { status: "fail", error: message };
    }
  },
  async onFinalFailure(ctx, error) {
    await setRender(ctx.payload.renderId, { status: "failed", error, completedAt: sql`now()` });
  },
});

interface StreamPublishPayload {
  productionId: string;
  episodeId: string;
  videoAssetId: string;
  title?: string;
}

defineJob<StreamPublishPayload>({
  type: "stream.publish",
  heavy: true,
  timeoutMs: 2 * 3600_000,
  async handler(ctx) {
    try {
      const result = await publishToStream({ ...ctx.payload, signal: ctx.signal });
      return { status: "done", result };
    } catch (err) {
      if (err instanceof HttpError && err.status < 500) return { status: "fail", error: err.message, retryable: false };
      throw err;
    }
  },
});

defineJob<{ productionId: string }>({
  type: "stream.end",
  async handler(ctx) {
    await endStream(ctx.payload.productionId);
    return { status: "done" };
  },
});
