import "server-only";
/**
 * Episode post-production jobs:
 *  - `director.music`   one score cue per scene (rendered while the shots are shot)
 *  - `director.edit`    auto-edit -> timeline, self-review passes (preview render, contact
 *                       sheet, Claude EditReview -> plan changes / shot regenerations)
 *  - `director.publish` final render -> poster -> live channel append -> story memory
 */
import { renderSettingsSchema, type Timeline } from "@/lib/timeline/schema";
import type { EpisodeScript, StoryBible } from "@/lib/director/schema";
import type { AssetRow, EpisodeRow, ProductionRow, ShotRow } from "@/server/db/schema";
import { assetLocalFile, getAsset, getAssets } from "@/server/assets";
import { createTimeline, getTimelineById, publishToStream, renderTimeline, updateTimeline } from "@/server/editor";
import { HttpError } from "@/server/http";
import { enqueue, getJob, type JobContext, type JobOutcome } from "@/server/jobs";
import { llmAvailable } from "@/server/llm";
import { contactSheet, detectVideoDefects, extractFrameAsset } from "@/server/media";
import { applyReview, autoEdit, describeTimeline, swapShotClips, type EditPlan, type MusicCue } from "./edit";
import { generationOutcomes, startGeneration } from "./gen";
import { toImagePart } from "./images";
import { JOB, isFundingError, pauseForFunding } from "./lifecycle";
import { mergeMemory, reviewCut, summarizeEpisode } from "./planner";
import { musicPrompt } from "./prompts";
import { routeAudio } from "./routing";
import { addMessage, jobActive, latestJob, listShots, loadEpisode, loadProduction, loadShot, updateEpisode, updateProduction, updateShot } from "./store";

const POLL_MS = 8_000;

interface EpisodeCtx {
  prod: ProductionRow;
  bible: StoryBible;
  episode: EpisodeRow;
  script: EpisodeScript;
}

async function loadEpisodeCtx(episodeId: string): Promise<EpisodeCtx | { skip: string }> {
  const episode = await loadEpisode(episodeId);
  if (!episode) return { skip: "episode missing" };
  const prod = await loadProduction(episode.productionId);
  if (!prod || prod.status === "stopped" || prod.status === "failed") return { skip: "production inactive" };
  if (!prod.bible || !episode.script) return { skip: "no bible / script" };
  return { prod, bible: prod.bible, episode, script: episode.script };
}

// ---------------------------------------------------------------------------
// Music
// ---------------------------------------------------------------------------

export interface MusicJobPayload {
  episodeId: string;
}
interface MusicState {
  gens?: Array<{ sceneIndex: number; genId: string }>;
}

export async function runMusicJob(ctx: JobContext<MusicJobPayload>): Promise<JobOutcome> {
  const c = await loadEpisodeCtx(ctx.payload.episodeId);
  if ("skip" in c) return { status: "done", result: { cues: [], skipped: c.skip } };
  if (!c.prod.settings.audio.music) return { status: "done", result: { cues: [] } };
  const state = { ...(ctx.state as MusicState) };
  try {
    if (!state.gens) {
      const choice = await routeAudio(c.prod, "music");
      if (!choice) {
        await addMessage(c.prod, { kind: "action", content: "No music model is available; this episode will be cut without a score." });
        return { status: "done", result: { cues: [] } };
      }
      const scenes = c.script.scenes.slice(0, 8);
      const gens: MusicState["gens"] = [];
      for (const scene of scenes) {
        const seconds = c.script.shots.filter((s) => s.sceneIndex === scene.index).reduce((a, s) => a + s.durationSec, 0);
        if (seconds <= 0) continue;
        const genId = await startGeneration(ctx, c.prod, {
          kind: "music",
          modelId: choice.model.id,
          key: `${c.episode.id}:music:${scene.index}:${choice.model.id}`,
          params: { prompt: musicPrompt(c.bible, scene), durationSec: Math.min(600, Math.ceil(seconds + 4)) },
        });
        gens.push({ sceneIndex: scene.index, genId });
      }
      state.gens = gens;
      if (gens.length) {
        await addMessage(c.prod, { kind: "action", content: `Scoring episode ${c.episode.index + 1}: ${gens.length} music cue${gens.length === 1 ? "" : "s"} (${c.bible.music.style}).`, data: { episodeId: c.episode.id } });
      }
    }
    const outcomes = await generationOutcomes(state.gens.map((g) => g.genId));
    if ([...outcomes.values()].some((o) => o.state === "pending")) return { status: "wait", delayMs: POLL_MS, state: state as Record<string, unknown> };
    const cues: MusicCue[] = [];
    for (const g of state.gens) {
      const o = outcomes.get(g.genId);
      if (o?.state !== "succeeded") continue;
      const audio = (await getAssets(o.assetIds)).find((a) => a.kind === "audio");
      if (audio) cues.push({ sceneIndex: g.sceneIndex, assetId: audio.id });
    }
    if (cues[0]) await updateEpisode(c.episode.id, { musicAssetId: cues[0].assetId });
    return { status: "done", result: { cues } };
  } catch (err) {
    if (isFundingError(err)) {
      await pauseForFunding(c.prod, err);
      return { status: "done", result: { cues: [], paused: true } };
    }
    throw err;
  }
}

async function musicCues(jobId: string | null | undefined): Promise<MusicCue[]> {
  if (!jobId) return [];
  const job = await getJob(jobId);
  const cues = (job?.result as { cues?: MusicCue[] } | null)?.cues;
  return Array.isArray(cues) ? cues : [];
}

// ---------------------------------------------------------------------------
// Regeneration (shared with the API)
// ---------------------------------------------------------------------------

/** Reset a shot so `director.shot` films it again (keeps the keyframe unless its prompt changed). */
export async function resetShotForRegeneration(shot: ShotRow, changes: { videoPrompt?: string; keyframePrompt?: string } = {}): Promise<ShotRow | null> {
  const spec = {
    ...shot.spec,
    ...(changes.videoPrompt?.trim() ? { videoPrompt: changes.videoPrompt.trim() } : {}),
    ...(changes.keyframePrompt?.trim() ? { keyframePrompt: changes.keyframePrompt.trim() } : {}),
  };
  const keepKeyframe = !changes.keyframePrompt?.trim() && !shot.spec.continuity.fromPreviousShot;
  return updateShot(shot.id, {
    spec,
    status: "pending",
    keyframeAssetId: keepKeyframe ? shot.keyframeAssetId : null,
    clipAssetId: null,
    finalAssetId: null,
    lastFrameAssetId: null,
    dialogueAssetIds: [],
    sfxAssetIds: [],
    trimInMs: null,
    trimOutMs: null,
    error: null,
  });
}

export async function enqueueShotJob(shot: Pick<ShotRow, "id" | "userId">, opts: { parentJobId?: string | null; modelId?: string | null; phase?: "keyframe" | "full" } = {}) {
  return enqueue(
    JOB.shot,
    { shotId: shot.id, phase: opts.phase ?? "full", modelId: opts.modelId ?? null },
    { userId: shot.userId, refType: "shot", refId: shot.id, parentJobId: opts.parentJobId ?? null, maxAttempts: 3, priority: 5 },
  );
}

// ---------------------------------------------------------------------------
// Edit
// ---------------------------------------------------------------------------

export interface EditJobPayload {
  episodeId: string;
  cut: number;
  musicJobId?: string | null;
}
interface EditState {
  plan?: EditPlan;
  pass?: number;
  regenerating?: string[];
  reviewsDone?: boolean;
}

async function collectAssets(shots: ShotRow[], cues: MusicCue[]): Promise<Map<string, AssetRow>> {
  const ids = new Set<string>();
  for (const s of shots) {
    for (const id of [s.finalAssetId, s.clipAssetId, s.keyframeAssetId, ...s.dialogueAssetIds, ...s.sfxAssetIds]) if (id) ids.add(id);
  }
  for (const c of cues) ids.add(c.assetId);
  const rows = await getAssets([...ids]);
  return new Map(rows.map((r) => [r.id, r]));
}

async function saveTimeline(c: EpisodeCtx, data: Timeline): Promise<string> {
  const name = `${c.bible.title}${c.prod.mode === "one_shot" ? "" : ` · Episode ${c.episode.index + 1}`} — director's cut`;
  if (c.episode.timelineId) {
    const existing = await getTimelineById(c.episode.timelineId);
    if (existing) {
      await updateTimeline(existing.id, c.prod.userId, data, undefined, { name });
      return existing.id;
    }
  }
  const row = await createTimeline(c.prod.userId, data, { name, productionId: c.prod.id, episodeId: c.episode.id });
  const ep = await updateEpisode(c.episode.id, { timelineId: row.id });
  if (ep) c.episode = ep;
  return row.id;
}

export async function runEditJob(ctx: JobContext<EditJobPayload>): Promise<JobOutcome> {
  const c = await loadEpisodeCtx(ctx.payload.episodeId);
  if ("skip" in c) return { status: "done", result: { skipped: c.skip } };
  const state: EditState = { ...(ctx.state as EditState) };
  const cues = await musicCues(ctx.payload.musicJobId);

  // Wait for in-edit regenerations.
  if (state.regenerating?.length) {
    const shots = await Promise.all(state.regenerating.map((id) => loadShot(id)));
    const busy = await Promise.all(state.regenerating.map((id) => latestJob(JOB.shot, "shot", id)));
    if (busy.some((j) => jobActive(j)) || shots.some((s) => s && !["ready", "failed", "skipped"].includes(s.status))) {
      return { status: "wait", delayMs: POLL_MS, state: state as Record<string, unknown> };
    }
    state.regenerating = [];
  }

  let shots = await listShots(c.episode.id);
  if (!shots.some((s) => s.status === "ready")) return { status: "fail", error: "No shot of this episode could be produced", retryable: false };

  // A re-cut of an existing (possibly hand-edited) timeline only swaps regenerated media.
  if (ctx.payload.cut > 1 && c.episode.timelineId) {
    const existing = await getTimelineById(c.episode.timelineId);
    if (existing) {
      const { timeline, changed } = swapShotClips(existing.data, shots);
      if (changed) await updateTimeline(existing.id, c.prod.userId, timeline);
      await addMessage(c.prod, { kind: "action", content: `Re-cut episode ${c.episode.index + 1}: swapped ${changed} regenerated shot${changed === 1 ? "" : "s"} into the timeline.`, data: { episodeId: c.episode.id, timelineId: existing.id } });
      return { status: "done", result: { timelineId: existing.id, swapped: changed } };
    }
  }

  await updateEpisode(c.episode.id, { status: "editing" });
  const plan: EditPlan = state.plan ?? {};
  let assets = await collectAssets(shots, cues);
  let timeline = autoEdit({ prod: c.prod, bible: c.bible, script: c.script, episodeIndex: c.episode.index, shots, assets, music: cues, plan });
  let timelineId = await saveTimeline(c, timeline);

  const passes = c.prod.settings.selfEdit.enabled ? c.prod.settings.selfEdit.passes : 0;
  if (!state.reviewsDone && passes > 0 && llmAvailable()) {
    for (let pass = state.pass ?? 0; pass < passes; pass++) {
      state.pass = pass + 1;
      let defects = "";
      try {
        const preview = await renderTimeline({
          userId: c.prod.userId,
          timeline,
          settings: renderSettingsSchema.parse({ resolution: "480p", preview: true, sidecarSubtitles: false }),
          productionId: c.prod.id,
          episodeId: c.episode.id,
          title: `Preview · ${c.script.title}`,
          signal: ctx.signal,
          timelineId,
        });
        const asset = await getAsset(preview.outputAssetId);
        if (asset) {
          const local = await assetLocalFile(asset);
          try {
            const d = await detectVideoDefects(local.path);
            defects = `Preview render: ${(preview.durationMs / 1000).toFixed(1)}s, black ${(d.blackRatio * 100).toFixed(0)}%, frozen ${(d.frozenRatio * 100).toFixed(0)}%${d.issues.length ? `, issues: ${d.issues.join("; ")}` : ""}`;
          } finally {
            await local.cleanup().catch(() => {});
          }
        }
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        defects = `Preview render failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      // Contact sheet: one row per shot in cut order.
      let sheet = null;
      const pic = timeline.tracks.find((t) => t.id === "video")?.clips ?? [];
      const ordered = pic.map((cl) => shots.find((s) => s.id === cl.shotId)).filter((s): s is ShotRow => !!s?.finalAssetId);
      const locals: Array<{ path: string; cleanup: () => Promise<void> }> = [];
      try {
        for (const s of ordered.slice(0, 24)) {
          const a = assets.get(s.finalAssetId!);
          if (a) locals.push(await assetLocalFile(a));
        }
        if (locals.length) {
          const buf = await contactSheet(locals.map((l) => l.path), { framesPerClip: 4, width: 1536, labels: ordered.slice(0, 24).map((s) => s.spec.key) });
          sheet = await toImagePart(buf, "Contact sheet (rows = shots in cut order)", 1568);
        }
      } catch (err) {
        ctx.log("contact sheet failed", err instanceof Error ? err.message : err);
      } finally {
        await Promise.all(locals.map((l) => l.cleanup().catch(() => {})));
      }
      let review;
      try {
        review = await reviewCut(c.prod, { edl: `${describeTimeline(timeline, shots)}\n${defects}`, contactSheet: sheet, signal: ctx.signal });
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        await addMessage(c.prod, { kind: "action", content: `Self-review skipped: ${err instanceof Error ? err.message : String(err)}` });
        break;
      }
      const ep = await updateEpisode(c.episode.id, { reviews: [...c.episode.reviews, review] });
      if (ep) c.episode = ep;
      const applied = applyReview(plan, review, shots.map((s) => s.spec.key));
      state.plan = applied.plan;
      Object.assign(plan, applied.plan);
      await addMessage(c.prod, {
        kind: "action",
        content: `Editor's pass ${pass + 1}: ${review.overall.toFixed(1)}/10 — ${review.pacing}${review.changes.length ? ` Applying ${review.changes.length} change${review.changes.length === 1 ? "" : "s"}.` : ""}`,
        data: { episodeId: c.episode.id, review },
      });
      if (applied.regenerate.length) {
        const ids: string[] = [];
        for (const r of applied.regenerate) {
          const shot = shots.find((s) => s.spec.key === r.shotKey);
          if (!shot) continue;
          const reset = await resetShotForRegeneration(shot, { videoPrompt: r.revisedVideoPrompt });
          if (!reset) continue;
          await enqueueShotJob(reset, { parentJobId: ctx.job.id });
          ids.push(shot.id);
        }
        if (ids.length) {
          state.regenerating = ids;
          await addMessage(c.prod, { kind: "action", content: `Reshooting ${ids.length} shot${ids.length === 1 ? "" : "s"} the editor flagged.`, data: { episodeId: c.episode.id } });
          return { status: "wait", delayMs: POLL_MS, state: state as Record<string, unknown> };
        }
      }
      shots = await listShots(c.episode.id);
      assets = await collectAssets(shots, cues);
      timeline = autoEdit({ prod: c.prod, bible: c.bible, script: c.script, episodeIndex: c.episode.index, shots, assets, music: cues, plan });
      timelineId = await saveTimeline(c, timeline);
      await ctx.saveState(state as Record<string, unknown>);
      if (review.approved && !review.changes.length) break;
    }
    state.reviewsDone = true;
  }
  const lengthSec = (Math.max(0, ...timeline.tracks.flatMap((t) => t.clips.map((cl) => (cl.type === "video" ? cl.startMs + cl.outMs - cl.inMs : cl.type === "image" ? cl.startMs + cl.durationMs : 0)))) / 1000).toFixed(1);
  await addMessage(c.prod, {
    kind: "milestone",
    content: `Cut assembled for episode ${c.episode.index + 1}: ${lengthSec}s, ${shots.filter((s) => s.status === "ready").length} shots, ${cues.length} music cue${cues.length === 1 ? "" : "s"}.`,
    data: { episodeId: c.episode.id, timelineId },
  });
  return { status: "done", result: { timelineId } };
}

// ---------------------------------------------------------------------------
// Publish
// ---------------------------------------------------------------------------

export interface PublishJobPayload {
  episodeId: string;
  cut: number;
}
interface PublishState {
  renderedVersion?: number;
  renderAssetId?: string;
  streamed?: boolean;
  summarized?: boolean;
}

export async function runPublishJob(ctx: JobContext<PublishJobPayload>): Promise<JobOutcome> {
  const c = await loadEpisodeCtx(ctx.payload.episodeId);
  if ("skip" in c) return { status: "done", result: { skipped: c.skip } };
  if (!c.episode.timelineId) return { status: "fail", error: "The episode has no timeline to render", retryable: false };
  const tl = await getTimelineById(c.episode.timelineId);
  if (!tl) return { status: "fail", error: "The episode timeline was deleted", retryable: false };
  const state: PublishState = { ...(ctx.state as PublishState) };
  const prod = c.prod;

  if (state.renderedVersion !== tl.version || !state.renderAssetId) {
    await updateEpisode(c.episode.id, { status: "rendering" });
    let lastProgress = 0;
    let out;
    try {
      out = await renderTimeline({
        userId: prod.userId,
        timeline: tl.data,
        settings: renderSettingsSchema.parse({
          resolution: prod.settings.render.resolution,
          burnSubtitles: prod.settings.render.burnSubtitles,
          sidecarSubtitles: prod.settings.audio.subtitles,
        }),
        productionId: prod.id,
        episodeId: c.episode.id,
        title: prod.mode === "one_shot" ? c.bible.title : `${c.bible.title} · Episode ${c.episode.index + 1}: ${c.script.title}`,
        signal: ctx.signal,
        timelineId: tl.id,
        onProgress: (f) => {
          if (f - lastProgress >= 0.05) {
            lastProgress = f;
            void ctx.setProgress(Math.min(0.9, f * 0.9)).catch(() => {});
          }
        },
      });
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      const message = err instanceof Error ? err.message : String(err);
      if (/not implemented/i.test(message)) return { status: "fail", error: `Rendering is unavailable: ${message}`, retryable: false };
      throw err;
    }
    let posterId: string | null = null;
    const renderAsset = await getAsset(out.outputAssetId);
    if (renderAsset) {
      try {
        posterId = (await extractFrameAsset(renderAsset, Math.min(1500, Math.round(out.durationMs / 3)))).id;
      } catch (err) {
        ctx.log("poster extraction failed", err instanceof Error ? err.message : err);
      }
    }
    await updateEpisode(c.episode.id, { renderAssetId: out.outputAssetId, subtitlesAssetId: out.subtitleAssetId, durationMs: out.durationMs, posterAssetId: posterId });
    if (!prod.coverAssetId && posterId) await updateProduction(prod.id, { coverAssetId: posterId });
    state.renderedVersion = tl.version;
    state.renderAssetId = out.outputAssetId;
    state.streamed = false;
    await ctx.saveState(state as Record<string, unknown>);
  }

  if (!state.streamed) {
    try {
      await publishToStream({ productionId: prod.id, episodeId: c.episode.id, videoAssetId: state.renderAssetId!, title: prod.mode === "one_shot" ? c.bible.title : `Episode ${c.episode.index + 1}: ${c.script.title}`, signal: ctx.signal });
    } catch (err) {
      if (err instanceof HttpError && err.code === "stream_ended") {
        ctx.log("live channel already ended; episode kept as VOD only");
      } else {
        if (ctx.signal.aborted) throw err;
        const message = err instanceof Error ? err.message : String(err);
        if (/not implemented/i.test(message)) return { status: "fail", error: `Live channel is unavailable: ${message}`, retryable: false };
        throw err;
      }
    }
    state.streamed = true;
    await ctx.saveState(state as Record<string, unknown>);
  }

  if (!state.summarized) {
    try {
      const summary = await summarizeEpisode(prod, c.bible, c.script, ctx.signal);
      const fresh = (await loadProduction(prod.id)) ?? prod;
      await updateProduction(prod.id, { memory: mergeMemory(fresh.memory, c.episode.index, c.script.title, summary) });
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      ctx.log("episode summary failed", err instanceof Error ? err.message : err);
      const fresh = (await loadProduction(prod.id)) ?? prod;
      await updateProduction(prod.id, {
        memory: mergeMemory(fresh.memory, c.episode.index, c.script.title, { summary: c.script.synopsis, endHook: c.script.endHook, openThreads: [], newFacts: [], characterStates: [] }),
      });
    }
    state.summarized = true;
  }

  const firstPublish = !c.episode.publishedAt;
  await updateEpisode(c.episode.id, { status: "published", publishedAt: c.episode.publishedAt ?? new Date(), error: null });
  await addMessage(prod, {
    kind: "milestone",
    content: firstPublish
      ? `${prod.mode === "one_shot" ? `"${c.bible.title}"` : `Episode ${c.episode.index + 1} "${c.script.title}"`} is live on the channel.`
      : `Director's cut of episode ${c.episode.index + 1} published (cut ${ctx.payload.cut}).`,
    data: { episodeId: c.episode.id, renderAssetId: state.renderAssetId },
  });
  return { status: "done", result: { renderAssetId: state.renderAssetId } };
}
