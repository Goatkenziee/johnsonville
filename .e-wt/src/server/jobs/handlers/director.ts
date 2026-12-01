/**
 * Job handlers: director (owner WP4). See src/server/director for the pipeline.
 *   director.tick     per-production orchestrator (dedupe `director:<productionId>`)
 *   director.bible    story bible
 *   director.cast     character sheets, location plates, voices
 *   director.script   episode script + shot rows
 *   director.replan   revise unstarted shots after a steering note
 *   director.shot     keyframe -> clip -> QA -> dialogue / SFX / lipsync -> last frame
 *   director.music    score cues per scene
 *   director.edit     auto-edit + self-review passes -> timeline
 *   director.publish  final render -> live channel -> story memory
 */
import { defineJob } from "@/server/jobs/registry";
import { JOB } from "@/server/director/lifecycle";
import { runTickJob } from "@/server/director/tick";
import { runBibleJob, runCastJob, runReplanJob, runScriptJob } from "@/server/director/preprod";
import { onShotFinalFailure, runShotJob, type ShotJobPayload } from "@/server/director/shot";
import { runEditJob, runMusicJob, runPublishJob, type EditJobPayload, type MusicJobPayload, type PublishJobPayload } from "@/server/director/post";
import { addMessage, loadEpisode, loadProduction, updateEpisode } from "@/server/director/store";

const MIN = 60_000;
const llmRetry = (attempt: number) => Math.min(15_000 * 2 ** (attempt - 1), 5 * MIN);

defineJob<{ productionId: string }>({ type: JOB.tick, handler: runTickJob, timeoutMs: 5 * MIN, retryDelayMs: (a) => Math.min(2_000 * 2 ** (a - 1), MIN) });

defineJob<{ productionId: string }>({ type: JOB.bible, handler: runBibleJob, timeoutMs: 20 * MIN, retryDelayMs: llmRetry });
defineJob<{ productionId: string }>({ type: JOB.cast, handler: runCastJob, timeoutMs: 10 * MIN });
defineJob<{ episodeId: string }>({ type: JOB.script, handler: runScriptJob, timeoutMs: 25 * MIN, retryDelayMs: llmRetry });
defineJob<{ episodeId: string; messageIds: string[] }>({ type: JOB.replan, handler: runReplanJob, timeoutMs: 15 * MIN, retryDelayMs: llmRetry });

defineJob<ShotJobPayload>({
  type: JOB.shot,
  handler: runShotJob,
  timeoutMs: 20 * MIN,
  onFinalFailure: onShotFinalFailure,
});

defineJob<MusicJobPayload>({ type: JOB.music, handler: runMusicJob, timeoutMs: 10 * MIN });

defineJob<EditJobPayload>({
  type: JOB.edit,
  handler: runEditJob,
  heavy: true,
  timeoutMs: 60 * MIN,
  onFinalFailure: async (ctx, error) => {
    const ep = await loadEpisode(ctx.payload.episodeId);
    if (!ep) return;
    await updateEpisode(ep.id, { error });
    const prod = await loadProduction(ep.productionId);
    if (prod) await addMessage(prod, { kind: "error", content: `Editing episode ${ep.index + 1} failed: ${error}` });
  },
});

defineJob<PublishJobPayload>({
  type: JOB.publish,
  handler: runPublishJob,
  heavy: true,
  timeoutMs: 60 * MIN,
  onFinalFailure: async (ctx, error) => {
    const ep = await loadEpisode(ctx.payload.episodeId);
    if (!ep) return;
    await updateEpisode(ep.id, { error });
    const prod = await loadProduction(ep.productionId);
    if (prod) await addMessage(prod, { kind: "error", content: `Publishing episode ${ep.index + 1} failed: ${error}` });
  },
});
