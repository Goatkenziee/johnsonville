import "server-only";
/**
 * The Director chat's tools. Each is a re-entrant step function: it starts work
 * (generations, shot / publish jobs), returns `{ wait }` while that work runs and is called
 * again with the same `st` object (persisted in the chat job's state) until it is `done`.
 * Generations go through the Director's startGeneration (normal billing, production budget,
 * the chat job is woken the moment an output lands).
 */
import crypto from "node:crypto";
import { z } from "zod";
import { and, count, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { jobs, shots as shotsTable, type EpisodeRow, type ProductionRow, type ShotRow } from "@/server/db/schema";
import { getAssets } from "@/server/assets";
import { getTimelineById, updateTimeline } from "@/server/editor";
import { HttpError } from "@/server/http";
import { enqueue, getJob } from "@/server/jobs";
import { generateStructured, llmAvailable } from "@/server/llm";
import { selectRoute } from "@/server/providers/registry";
import { getModel, listModels, type ModelDef } from "@/lib/models";
import { CAMERA_MOTIONS, getPreset } from "@/lib/presets";
import { NARRATOR_KEY } from "@/lib/director/format";
import { QUALITY_TIERS, PRODUCTION_MODES, shotSpecSchema, type EpisodeScript, type ShotSpec, type StoryBible } from "@/lib/director/schema";
import { STYLES, applyStyleToBible, applyStyleToSettings, getStyle, isStillsStyle } from "@/lib/director/styles";
import { TRANSITIONS, timelineDurationMs, type Timeline } from "@/lib/timeline/schema";
import { ASPECT_RATIOS, TASK_KINDS, type InputRef, type TaskKind } from "@/lib/types/generation";
import { newId } from "@/lib/ids";
import { pauseProduction, regenerateShot, resumeProduction, stopProduction } from "../index";
import { autoEdit } from "../edit";
import { generationOutcomes, startGeneration } from "../gen";
import { JOB, kickTick } from "../lifecycle";
import { enqueueShotJob } from "../post";
import { modelAvailable, rankModels, routeAudio } from "../routing";
import { addMessage, listEpisodes, listShots, loadEpisode, loadProduction, updateEpisode, updateProduction, updateShot } from "../store";
import { pickVoice } from "../voices";
import { productionContext, pickEpisode } from "./context";
import { COLOR_GRADES, applyTimelineOps, insertionPoint, pictureClips, replaceMusic, spliceTimeline, type OpContext, type TimelineOp } from "./timeline-ops";
import { defineTool, type ChatTool, type ToolEnv, type ToolResult, type ToolStep } from "./types";

const POLL_MS = 6_000;
const FINISHED: ProductionRow["status"][] = ["completed", "stopped", "failed"];

const done = (summary: string, extra: Omit<ToolResult, "ok" | "summary"> = {}): ToolStep => ({ done: { ok: true, summary, ...extra } });
const fail = (summary: string, extra: Omit<ToolResult, "ok" | "summary"> = {}): ToolStep => ({ done: { ok: false, summary, ...extra } });
const waitStep = (ms = POLL_MS): ToolStep => ({ wait: ms });

function h(text: string): string {
  return crypto.createHash("sha1").update(text).digest("hex").slice(0, 10);
}

/** Stable generation / job key for this tool call. */
function callKey(env: ToolEnv, part: string): string {
  return `chat:${env.messageId}:${env.callId}:${part}`;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

async function episodeFor(env: ToolEnv, episodeNumber: number | undefined): Promise<EpisodeRow | null> {
  return pickEpisode(await listEpisodes(env.prod.id), episodeNumber);
}

function epLabel(prod: ProductionRow, ep: EpisodeRow): string {
  return prod.mode === "one_shot" ? "the film" : `episode ${ep.index + 1}`;
}

/** Choose a model: explicit id (validated + available), then preferred ids, then the best ranked. */
async function chooseModel(userId: string, kinds: TaskKind[], opts: { explicit?: string | null; preferred?: Array<string | null | undefined>; tier?: ProductionRow["qualityTier"]; aspectRatio?: string }): Promise<{ model: ModelDef; kind: TaskKind }> {
  if (opts.explicit) {
    const model = getModel(opts.explicit);
    if (!model) throw new HttpError(400, `There is no model called "${opts.explicit}". Ask me to list models.`, "unknown_model");
    const kind = kinds.find((k) => model.kinds.includes(k));
    if (!kind) throw new HttpError(400, `${model.name} can't do that (it supports ${model.kinds.join(", ")}).`, "wrong_model_kind");
    if (!(await modelAvailable(userId, model, kind))) throw new HttpError(400, `${model.name} isn't available on this account right now (no provider key configured).`, "model_unavailable");
    return { model, kind };
  }
  for (const id of opts.preferred ?? []) {
    const model = id ? getModel(id) : undefined;
    const kind = model && kinds.find((k) => model.kinds.includes(k));
    if (model && kind && (await modelAvailable(userId, model, kind))) return { model, kind };
  }
  const ranked = await rankModels(userId, { kinds, tier: opts.tier ?? "standard", aspectRatio: opts.aspectRatio });
  if (!ranked[0]) throw new HttpError(400, "No model is available for that right now.", "no_model");
  return ranked[0];
}

type GenWait = { state: "pending" } | { state: "failed"; error: string } | { state: "done"; assetIds: string[] };

async function awaitGenerations(ids: string[]): Promise<GenWait> {
  const out = await generationOutcomes(ids);
  const vals = [...out.values()];
  if (vals.some((o) => o.state === "pending")) return { state: "pending" };
  const failed = vals.find((o) => o.state === "failed");
  if (failed && failed.state === "failed" && vals.every((o) => o.state === "failed")) return { state: "failed", error: failed.error };
  return { state: "done", assetIds: vals.flatMap((o) => (o.state === "succeeded" ? o.assetIds : [])) };
}

async function opContext(shots: ShotRow[], timeline: Timeline): Promise<OpContext> {
  const ids = [...new Set(timeline.tracks.flatMap((t) => t.clips.map((c) => ("assetId" in c ? c.assetId : null)).filter((x): x is string => !!x)))];
  const assets = await getAssets(ids);
  return {
    sceneOf: new Map(shots.map((s) => [s.id, s.spec.sceneIndex])),
    keyOf: new Map(shots.map((s) => [s.id, s.spec.key])),
    sourceMs: new Map(assets.filter((a) => a.durationMs).map((a) => [a.id, a.durationMs!])),
  };
}

/**
 * Save an edited timeline and, when the episode is already published, re-render and
 * republish it as a director's cut (a `director.publish` child of the chat job). Re-entrant
 * through `st.publishJobId`.
 */
async function saveAndRepublish(env: ToolEnv, st: Record<string, unknown>, ep: EpisodeRow, timeline: Timeline | null, what: string): Promise<ToolStep> {
  let fresh = (await loadEpisode(ep.id)) ?? ep;
  const label = epLabel(env.prod, fresh);
  if (!st.saved) {
    // The auto-editor rebuilds the timeline while editing: don't race it.
    if (fresh.status === "editing" && !st.publishJobId) return fail(`${label[0]!.toUpperCase()}${label.slice(1)} is being cut right now; ask me again in a minute and I'll apply it to the finished cut.`, { episodeIndex: fresh.index });
    // A render is in flight: let it finish, then apply the change and re-render.
    if (fresh.status === "rendering") return waitStep();
    if (timeline && fresh.timelineId) await updateTimeline(fresh.timelineId, env.userId, timeline);
    st.saved = true;
    fresh = (await loadEpisode(ep.id)) ?? fresh;
  }
  if (!st.publishJobId) {
    if (fresh.status !== "published") {
      return done(`${what}. ${label[0]!.toUpperCase()}${label.slice(1)} isn't published yet, so the change goes into the cut being finished now.`, { episodeIndex: fresh.index });
    }
    if (env.prod.status === "stopped") return done(`${what}. The production is stopped, so I saved the change to the timeline without re-rendering.`, { episodeIndex: fresh.index });
    const [{ n }] = await db.select({ n: count() }).from(jobs).where(and(eq(jobs.type, JOB.publish), eq(jobs.refType, "episode"), eq(jobs.refId, fresh.id)));
    const job = await enqueue(
      JOB.publish,
      { episodeId: fresh.id, cut: Number(n ?? 0) + 1 },
      { userId: env.userId, parentJobId: env.job.job.id, refType: "episode", refId: fresh.id, dedupeKey: callKey(env, "publish"), maxAttempts: 2, priority: 3 },
    );
    st.publishJobId = job.id;
    return waitStep(3_000);
  }
  const job = await getJob(String(st.publishJobId));
  if (!job) return fail(`${what}, but the re-render disappeared.`, { episodeIndex: fresh.index });
  if (job.status === "queued" || job.status === "running" || job.status === "waiting") return waitStep();
  if (job.status !== "succeeded") return fail(`${what}, but re-rendering ${label} failed: ${job.error ?? job.status}. The edit is saved in the timeline.`, { episodeIndex: fresh.index });
  const renderAssetId = (job.result as { renderAssetId?: string } | null)?.renderAssetId;
  return done(`${what}. Director's cut of ${label} re-rendered and published.`, { episodeIndex: fresh.index, assetIds: renderAssetId ? [renderAssetId] : [], data: { renderAssetId } });
}

function scriptShots(shots: ShotRow[]): ShotRow[] {
  return shots.filter((s) => s.status !== "skipped").sort((a, b) => a.index - b.index);
}

// ---------------------------------------------------------------------------
// Schemas (strict-tool friendly: flat objects, optional fields)
// ---------------------------------------------------------------------------

const episodeNumber = z.number().int().min(1).optional().describe("1-based episode number; omit for the episode on screen (the latest with a cut)");
const target = z
  .object({
    shotKey: z.string().optional().describe("shot key, e.g. 's2-03'"),
    shotNumber: z.number().int().min(1).optional().describe("1-based position in the current cut"),
    sceneNumber: z.number().int().min(1).optional().describe("1-based scene number (all its shots)"),
  })
  .describe("what to change: one of shotKey, shotNumber or sceneNumber");

const editOpSchema = z.object({
  type: z.enum(["trim", "remove", "reorder", "transition", "title_card", "subtitles", "caption_style", "color_grade", "speed", "music_volume"]),
  target: target.optional().describe("required for remove / reorder / transition / speed; optional for trim (whole episode) and color_grade (whole episode)"),
  startSec: z.number().min(-10).max(30).optional().describe("trim: seconds to cut from the start (negative extends)"),
  endSec: z.number().min(-10).max(30).optional().describe("trim: seconds to cut from the end (negative extends)"),
  toPosition: z.number().int().min(1).optional().describe("reorder: new 1-based position"),
  transition: z.enum(TRANSITIONS).optional().describe("transition: type into the target shot"),
  text: z.string().max(120).optional().describe("title_card: text; empty string removes it"),
  enabled: z.boolean().optional().describe("subtitles: on/off"),
  burnIn: z.boolean().optional().describe("caption_style: burn captions into the picture"),
  grade: z.enum(Object.keys(COLOR_GRADES) as [keyof typeof COLOR_GRADES, ...Array<keyof typeof COLOR_GRADES>]).optional().describe("color_grade preset"),
  speed: z.number().min(0.25).max(4).optional().describe("speed: playback rate (0.5 = slow motion)"),
  volume: z.number().min(0).max(1.5).optional().describe("music_volume: 0..1.5 (0.35 is the default bed)"),
});

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

const getProductionState = defineTool({
  name: "get_production_state",
  description: "Read the production's current state: episodes with progress, the focused episode's shot list and its current cut (picture order), cast, music. Call it before editing if you are unsure what is on screen.",
  schema: z.object({ episodeNumber }),
  label: () => "Checking the production",
  run: async (env, input) => done("Here is the production state.", { data: { state: await productionContext(env.prod, { episodeNumber: input.episodeNumber }) } }),
});

const listModelsTool = defineTool({
  name: "list_models",
  description: "List the generation models in the catalog (any can be used in the other tools via modelId). Filter by kind (e.g. text-to-image, image-edit, image-to-video, text-to-video, music, text-to-speech) or modality.",
  schema: z.object({
    kind: z.enum(TASK_KINDS).optional(),
    modality: z.enum(["image", "video", "audio"]).optional(),
    search: z.string().max(60).optional().describe("substring of the model name / id"),
  }),
  label: (i) => `Looking up ${i.kind ?? i.modality ?? "all"} models`,
  run: async (env, input) => {
    const q = input.search?.toLowerCase();
    const models = listModels().filter((m) => (!input.kind || m.kinds.includes(input.kind)) && (!input.modality || m.modality === input.modality) && (!q || m.id.includes(q) || m.name.toLowerCase().includes(q)));
    const rows = [];
    for (const m of models.slice(0, 60)) {
      const kind = input.kind ?? m.kinds[0]!;
      rows.push({ id: m.id, name: m.name, vendor: m.vendor, modality: m.modality, kinds: m.kinds, quality: m.quality, speed: m.speed, available: await modelAvailable(env.userId, m, kind) });
    }
    return done(`${rows.length} model${rows.length === 1 ? "" : "s"} found.`, { data: { models: rows } });
  },
});

const generateImage = defineTool({
  name: "generate_image",
  description:
    "Generate an image (poster, thumbnail, character reference, location, concept art) with any image model — default the best available (Nano Banana Pro). Optional reference images (the user's attachments or existing asset ids). The image is shown in the chat; it can be attached to a cast member or location as the new reference, or set as the production cover.",
  schema: z.object({
    prompt: z.string().min(2).max(4000),
    modelId: z.string().optional().describe("catalog model id, e.g. nano-banana-pro, gpt-image-2, seedream-5.5"),
    referenceAssetIds: z.array(z.string()).max(8).optional(),
    aspectRatio: z.enum(ASPECT_RATIOS).optional(),
    numOutputs: z.number().int().min(1).max(4).optional(),
    attachToCharacterKey: z.string().optional().describe("bible character key whose reference sheet this replaces"),
    attachToLocationKey: z.string().optional().describe("bible location key whose plate this replaces"),
    setAsCover: z.boolean().optional().describe("use it as the production's cover / poster"),
  }),
  label: (i) => `Generating an image: ${i.prompt.slice(0, 60)}`,
  run: async (env, input, st) => {
    const prod = env.prod;
    if (!st.genId) {
      const refs = [...new Set([...(input.referenceAssetIds ?? [])])];
      const refRows = refs.length ? await getAssets(refs) : [];
      const usable = refRows.filter((a) => a.kind === "image" && (a.userId === env.userId || a.userId === null || a.isPublic)).map((a) => a.id);
      const kinds: TaskKind[] = usable.length ? ["image-edit", "image-to-image", "text-to-image"] : ["text-to-image", "image-edit"];
      const style = getStyle(prod.settings.styleId);
      const { model, kind } = await chooseModel(env.userId, kinds, { explicit: input.modelId ?? env.request.modelId, preferred: ["nano-banana-pro", style?.recommendedModels.image, prod.settings.models.image], tier: prod.qualityTier });
      const inputs: InputRef[] = kind === "text-to-image" ? [] : usable.slice(0, model.capabilities.maxReferenceImages ?? 6).map((assetId) => ({ role: "reference" as const, assetId }));
      const aspect = input.aspectRatio ?? (input.attachToCharacterKey ? "16:9" : (prod.aspectRatio as (typeof ASPECT_RATIOS)[number]));
      st.genId = await startGeneration(env.job, prod, {
        kind: kind === "text-to-image" || inputs.length ? kind : "text-to-image",
        modelId: model.id,
        key: callKey(env, `img:${h(input.prompt + model.id)}`),
        params: { prompt: input.prompt, aspectRatio: aspect, numOutputs: input.numOutputs ?? 1 },
        inputs,
      });
      st.modelName = model.name;
      return waitStep(2_000);
    }
    const r = await awaitGenerations([String(st.genId)]);
    if (r.state === "pending") return waitStep();
    if (r.state === "failed") return fail(`The image couldn't be generated: ${r.error}`);
    const images = (await getAssets(r.assetIds)).filter((a) => a.kind === "image").map((a) => a.id);
    if (!images.length) return fail("The model returned no image.");
    const notes: string[] = [];
    const fresh = (await loadProduction(prod.id)) ?? prod;
    if (input.attachToCharacterKey && fresh.bible?.characters.some((c) => c.key === input.attachToCharacterKey)) {
      await updateProduction(prod.id, { castMap: { ...fresh.castMap, [input.attachToCharacterKey]: { ...(fresh.castMap[input.attachToCharacterKey] ?? {}), sheetAssetId: images[0]! } } });
      notes.push(`it is now ${fresh.bible.characters.find((c) => c.key === input.attachToCharacterKey)!.name}'s reference for new shots`);
    }
    if (input.attachToLocationKey && fresh.bible?.locations.some((l) => l.key === input.attachToLocationKey)) {
      await updateProduction(prod.id, { locationMap: { ...fresh.locationMap, [input.attachToLocationKey]: images[0]! } });
      notes.push("it is now the location's reference plate");
    }
    if (input.setAsCover) {
      await updateProduction(prod.id, { coverAssetId: images[0]! });
      notes.push("set as the cover");
    }
    return done(`Made ${images.length === 1 ? "an image" : `${images.length} images`} with ${String(st.modelName ?? "the image model")}${notes.length ? `; ${notes.join(", ")}` : ""}.`, { assetIds: images, data: { assetIds: images } });
  },
});

const generateVideo = defineTool({
  name: "generate_video",
  description: "Generate a video clip with any video model (optionally from a start-frame image) and optionally insert it into an episode's cut after a given shot, then republish.",
  schema: z.object({
    prompt: z.string().min(2).max(4000),
    modelId: z.string().optional().describe("catalog video model id, e.g. kling-4, veo-3.1, seedance-2.5"),
    startFrameAssetId: z.string().optional(),
    durationSec: z.number().min(2).max(20).optional(),
    cameraMotionId: z.string().optional().describe("camera preset id"),
    insert: z
      .object({ episodeNumber, afterShot: z.number().int().min(0).optional().describe("insert after this 1-based cut position (0 = at the start; omit = at the end)") })
      .optional(),
  }),
  label: (i) => `Generating a clip: ${i.prompt.slice(0, 60)}`,
  run: async (env, input, st) => {
    const prod = env.prod;
    if (!st.genId) {
      const start = input.startFrameAssetId ? (await getAssets([input.startFrameAssetId]))[0] : undefined;
      const usableStart = start && start.kind === "image" && (start.userId === env.userId || start.isPublic || start.userId === null) ? start : undefined;
      const kinds: TaskKind[] = usableStart ? ["image-to-video", "text-to-video"] : ["text-to-video", "image-to-video"];
      const { model, kind } = await chooseModel(env.userId, kinds, { explicit: input.modelId ?? env.request.modelId, preferred: [prod.settings.models.video, getStyle(prod.settings.styleId)?.recommendedModels.video], tier: prod.qualityTier, aspectRatio: prod.aspectRatio });
      const realKind: TaskKind = kind === "image-to-video" && !usableStart ? "text-to-video" : kind;
      st.genId = await startGeneration(env.job, prod, {
        kind: realKind,
        modelId: model.id,
        key: callKey(env, `vid:${h(input.prompt + model.id)}`),
        params: {
          prompt: input.prompt,
          aspectRatio: prod.aspectRatio as (typeof ASPECT_RATIOS)[number],
          durationSec: input.durationSec ?? 5,
          cameraMotionId: input.cameraMotionId && getPreset(input.cameraMotionId) ? input.cameraMotionId : undefined,
        },
        inputs: realKind === "image-to-video" && usableStart ? [{ role: "start_frame", assetId: usableStart.id }] : [],
      });
      st.modelName = model.name;
      return waitStep(3_000);
    }
    if (!st.clipId) {
      const r = await awaitGenerations([String(st.genId)]);
      if (r.state === "pending") return waitStep();
      if (r.state === "failed") return fail(`The clip couldn't be generated: ${r.error}`);
      const clip = (await getAssets(r.assetIds)).find((a) => a.kind === "video");
      if (!clip) return fail("The model returned no video.");
      st.clipId = clip.id;
      st.clipMs = clip.durationMs ?? Math.round((input.durationSec ?? 5) * 1000);
    }
    const clipId = String(st.clipId);
    if (!input.insert) return done(`Made a ${((Number(st.clipMs) || 0) / 1000).toFixed(1)}s clip with ${String(st.modelName ?? "the video model")}.`, { assetIds: [clipId], data: { assetIds: [clipId] } });
    const ep = await episodeFor(env, input.insert.episodeNumber);
    if (!ep?.timelineId) return done(`Made the clip, but there is no cut to insert it into yet.`, { assetIds: [clipId] });
    const tl = await getTimelineById(ep.timelineId);
    if (!tl) return fail("The episode's timeline is missing.");
    if (!st.spliced) {
      const len = Number(st.clipMs) || 5000;
      const mini: Timeline = {
        ...tl.data,
        tracks: [{ id: "video", type: "video", name: "Picture", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: [{ id: "gen", type: "video", startMs: 0, label: "inserted clip", assetId: clipId, inMs: 0, outMs: len, speed: 1, volume: 0.6, useSourceAudio: true, fit: "cover", transitionIn: { type: "dissolve", durationMs: 400 } }] }],
        markers: [],
      };
      const at = insertionPoint(tl.data, input.insert.afterShot);
      st.timeline = spliceTimeline(tl.data, mini, at, `ins${h(env.callId)}`);
      st.spliced = true;
    }
    const step = await saveAndRepublish(env, st, ep, st.timeline as Timeline, `Inserted the new clip into ${epLabel(prod, ep)}`);
    if ("done" in step) step.done.assetIds = [clipId, ...(step.done.assetIds ?? [])];
    return step;
  },
});

const regenerateShotTool = defineTool({
  name: "regenerate_shot",
  description:
    "Reshoot one shot of an episode with a revised prompt and/or a different video model (stills styles redraw the frame). The shot is regenerated by the Director's pipeline, swapped into the cut and the episode is republished as a director's cut automatically.",
  schema: z.object({
    episodeNumber,
    shotNumber: z.number().int().min(1).optional().describe("1-based shot number in the episode's script order"),
    shotKey: z.string().optional(),
    videoPrompt: z.string().max(4000).optional().describe("what the shot should show / how it moves now"),
    keyframePrompt: z.string().max(4000).optional().describe("new first-frame description (redraws the keyframe)"),
    modelId: z.string().optional().describe("video model to use for this shot"),
  }),
  label: (i) => `Reshooting shot ${i.shotKey ?? i.shotNumber ?? "?"}`,
  run: async (env, input) => {
    const ep = await episodeFor(env, input.episodeNumber);
    if (!ep) return fail("There is no episode yet.");
    const list = scriptShots(await listShots(ep.id));
    const shot = input.shotKey ? list.find((s) => s.spec.key.toLowerCase() === input.shotKey!.toLowerCase()) : input.shotNumber ? list[input.shotNumber - 1] : undefined;
    if (!shot) return fail(`${epLabel(env.prod, ep)} has ${list.length} shots; I couldn't find ${input.shotKey ? `shot ${input.shotKey}` : `shot ${input.shotNumber ?? "?"}`}.`);
    const stills = isStillsStyle(env.prod.settings);
    let videoPrompt = input.videoPrompt?.trim();
    let keyframePrompt = input.keyframePrompt?.trim();
    // Revisions are layered onto the original so the shot keeps its cast / place / framing.
    if (videoPrompt && videoPrompt.length < 200) videoPrompt = `${shot.spec.videoPrompt} Revision: ${videoPrompt}.`;
    if (stills && videoPrompt && !keyframePrompt) {
      keyframePrompt = `${shot.spec.keyframePrompt} Revision: ${input.videoPrompt!.trim()}.`;
      videoPrompt = undefined;
    }
    const modelId = input.modelId && !stills ? input.modelId : undefined;
    if (modelId) {
      const m = getModel(modelId);
      if (!m || m.modality !== "video") return fail(`"${modelId}" isn't a video model.`);
    }
    await regenerateShot(shot.id, env.userId, { videoPrompt, keyframePrompt, modelId });
    const n = list.indexOf(shot) + 1;
    return done(`Reshooting shot ${n} (${shot.spec.key})${modelId ? ` with ${getModel(modelId)?.name ?? modelId}` : ""}${videoPrompt || keyframePrompt ? " with the new direction" : ""}. When it lands I'll swap it into the cut and republish ${epLabel(env.prod, ep)}.`, {
      episodeIndex: ep.index,
      data: { shotId: shot.id, shotKey: shot.spec.key },
    });
  },
});

const editEpisode = defineTool({
  name: "edit_episode",
  description:
    "Edit an episode's cut: trim (shorter/longer), remove or reorder shots, transitions, title card, subtitles on/off, burned-in captions, color grade (warm, cool, black_and_white, vivid, muted, dark, bright, vintage, neutral), speed (slow motion), music volume. Shot numbers refer to positions in the CURRENT CUT. Re-renders and republishes the episode.",
  schema: z.object({ episodeNumber, ops: z.array(editOpSchema).min(1).max(20) }),
  label: (i) => `Editing the cut (${[...new Set(i.ops.map((o) => o.type.replace(/_/g, " ")))].join(", ")})`,
  run: async (env, input, st) => {
    const ep = await episodeFor(env, input.episodeNumber);
    if (!ep) return fail("There is no episode yet.");
    if (!st.applied) {
      const captionOps = input.ops.filter((o) => o.type === "caption_style" || o.type === "subtitles");
      if (captionOps.length) {
        const fresh = (await loadProduction(env.prod.id)) ?? env.prod;
        const render = { ...fresh.settings.render };
        const audio = { ...fresh.settings.audio };
        for (const o of captionOps) {
          if (o.type === "caption_style") {
            render.burnSubtitles = o.burnIn ?? true;
            if (render.burnSubtitles) audio.subtitles = true;
          } else if (o.enabled !== undefined) {
            audio.subtitles = o.enabled;
            if (!o.enabled) render.burnSubtitles = false;
          }
        }
        env.prod = (await updateProduction(env.prod.id, { settings: { ...fresh.settings, render, audio } })) ?? env.prod;
      }
      if (!ep.timelineId) {
        st.applied = true;
        return done(`Noted for ${epLabel(env.prod, ep)}: it hasn't been cut yet${captionOps.length ? "; caption settings are updated for its cut" : ""}. Ask again once it's on screen for shot-level edits.`, { episodeIndex: ep.index });
      }
      const tl = await getTimelineById(ep.timelineId);
      if (!tl) return fail("The episode's timeline is missing.");
      const shots = await listShots(ep.id);
      const ops: TimelineOp[] = [];
      for (const o of input.ops) {
        switch (o.type) {
          case "trim":
            ops.push({ type: "trim", target: o.target, startSec: o.startSec, endSec: o.endSec ?? (o.startSec === undefined ? 1 : undefined) });
            break;
          case "remove":
            if (o.target) ops.push({ type: "remove", target: o.target });
            break;
          case "reorder":
            if (o.target && o.toPosition) ops.push({ type: "reorder", target: o.target, toPosition: o.toPosition });
            break;
          case "transition":
            if (o.target) ops.push({ type: "transition", target: o.target, transition: o.transition ?? "dissolve" });
            break;
          case "title_card":
            ops.push({ type: "title_card", text: o.text ?? null });
            break;
          case "subtitles":
            ops.push({ type: "subtitles", enabled: o.enabled ?? true });
            break;
          case "caption_style":
            if ((o.burnIn ?? true) === true) ops.push({ type: "subtitles", enabled: true });
            break;
          case "color_grade":
            ops.push({ type: "color_grade", target: o.target, grade: o.grade ?? "neutral" });
            break;
          case "speed":
            if (o.target) ops.push({ type: "speed", target: o.target, speed: o.speed ?? 1 });
            break;
          case "music_volume":
            ops.push({ type: "music_volume", volume: o.volume ?? 0.35 });
            break;
        }
      }
      const res = applyTimelineOps(tl.data, ops, await opContext(shots, tl.data));
      if (!res.applied.length && !captionOps.length) return fail(`Nothing changed: ${res.skipped.join("; ") || "no applicable edits"}.`, { episodeIndex: ep.index });
      st.timeline = res.timeline;
      st.summary = [...res.applied, ...captionOps.map((o) => (o.type === "caption_style" ? (o.burnIn === false ? "Captions no longer burned in" : "Captions burned into the picture") : null)).filter(Boolean)].join("; ");
      st.skipped = res.skipped;
      st.applied = true;
    }
    const step = await saveAndRepublish(env, st, ep, (st.timeline as Timeline | undefined) ?? null, String(st.summary ?? "Edited the cut"));
    if ("done" in step && Array.isArray(st.skipped) && st.skipped.length) step.done.summary += ` (Skipped: ${(st.skipped as string[]).join("; ")}.)`;
    return step;
  },
});

const changeMusic = defineTool({
  name: "change_music",
  description:
    "Change an episode's music: compose a new score with the music model from a style / mood / instrumentation / tempo (whole episode or one scene), or just change the music volume. Replaces the music track, re-renders and republishes. By default the new direction also applies to future episodes.",
  schema: z.object({
    episodeNumber,
    sceneNumber: z.number().int().min(1).optional(),
    style: z.string().max(200).optional(),
    mood: z.string().max(200).optional(),
    instrumentation: z.string().max(200).optional(),
    tempoBpm: z.number().int().min(40).max(220).optional(),
    volume: z.number().min(0).max(1.5).optional().describe("music bed level, 0.35 default"),
    modelId: z.string().optional().describe("music model id"),
    applyToSeries: z.boolean().optional().describe("also use this direction for future episodes (default true)"),
  }),
  label: (i) => (i.style || i.mood || i.instrumentation ? `Composing new music: ${[i.mood, i.style, i.instrumentation].filter(Boolean).join(", ").slice(0, 70)}` : "Adjusting the music level"),
  run: async (env, input, st) => {
    const prod = env.prod;
    const ep = await episodeFor(env, input.episodeNumber);
    const recompose = !!(input.style || input.mood || input.instrumentation || input.tempoBpm);
    const bible = prod.bible;
    if (!st.bibleUpdated && recompose && bible && input.applyToSeries !== false) {
      const music: StoryBible["music"] = {
        style: input.style ?? bible.music.style,
        instrumentation: input.instrumentation ?? bible.music.instrumentation,
        mood: input.mood ?? bible.music.mood,
        tempoBpm: input.tempoBpm ?? bible.music.tempoBpm,
      };
      env.prod = (await updateProduction(prod.id, { bible: { ...bible, music } })) ?? prod;
      st.bibleUpdated = true;
    }
    if (!ep) return done("Saved the new music direction; it will be used for the first episode.");
    if (!ep.timelineId) return done(`Saved the new music direction; ${epLabel(prod, ep)} is still being made and its next cut will use it.`, { episodeIndex: ep.index });
    const tl = await getTimelineById(ep.timelineId);
    if (!tl) return fail("The episode's timeline is missing.");
    if (!recompose) {
      if (!st.timeline) {
        const res = applyTimelineOps(tl.data, [{ type: "music_volume", volume: input.volume ?? 0.35 }], await opContext([], tl.data));
        if (!res.applied.length) return fail(`${epLabel(prod, ep)} has no music to adjust; ask for new music instead.`, { episodeIndex: ep.index });
        st.timeline = res.timeline;
      }
      return saveAndRepublish(env, st, ep, st.timeline as Timeline, input.volume === 0 ? "Muted the music" : `Music level set to ${Math.round((input.volume ?? 0.35) * 100)}%`);
    }
    // Span: whole episode or one scene.
    const shots = await listShots(ep.id);
    let span = { from: 0, to: timelineDurationMs(tl.data) };
    if (input.sceneNumber) {
      const sceneShots = new Set(shots.filter((s) => s.spec.sceneIndex === input.sceneNumber! - 1).map((s) => s.id));
      const pics = pictureClips(tl.data).filter((c) => c.shotId && sceneShots.has(c.shotId));
      if (!pics.length) return fail(`Scene ${input.sceneNumber} isn't in the current cut.`, { episodeIndex: ep.index });
      span = { from: Math.min(...pics.map((c) => c.startMs)), to: Math.max(...pics.map((c) => c.startMs + (c.type === "video" ? Math.round((c.outMs - c.inMs) / c.speed) : c.durationMs))) };
    }
    if (!st.genId) {
      const music = (await chooseModel(env.userId, ["music"], { explicit: input.modelId, preferred: [prod.settings.models.music, (await routeAudio(prod, "music"))?.model.id] }).catch(() => null)) ?? null;
      if (!music) return fail("No music model is available right now.");
      const base = env.prod.bible?.music ?? bible?.music;
      const prompt = [
        `${input.style ?? base?.style ?? getStyle(prod.settings.styleId)?.pipeline.musicStyle ?? "cinematic"} score`,
        input.instrumentation ?? base?.instrumentation,
        `mood: ${input.mood ?? base?.mood ?? "cinematic"}`,
        input.tempoBpm ?? base?.tempoBpm ? `${input.tempoBpm ?? base?.tempoBpm} BPM` : null,
        "instrumental, no vocals, loopable underscore for film",
      ]
        .filter(Boolean)
        .join(", ");
      st.genId = await startGeneration(env.job, prod, {
        kind: "music",
        modelId: music.model.id,
        key: callKey(env, `music:${h(prompt)}`),
        params: { prompt, durationSec: Math.min(600, Math.ceil((span.to - span.from) / 1000 + 2)) },
      });
      st.prompt = prompt;
      return waitStep(2_000);
    }
    if (!st.timeline) {
      const r = await awaitGenerations([String(st.genId)]);
      if (r.state === "pending") return waitStep();
      if (r.state === "failed") return fail(`The new music couldn't be generated: ${r.error}`, { episodeIndex: ep.index });
      const audio = (await getAssets(r.assetIds)).find((a) => a.kind === "audio");
      if (!audio) return fail("The music model returned no audio.");
      st.timeline = replaceMusic(tl.data, audio.id, audio.durationMs ?? span.to - span.from, { fromMs: span.from, toMs: span.to, volume: input.volume });
      st.musicAssetId = audio.id;
      if (!input.sceneNumber) await updateEpisode(ep.id, { musicAssetId: audio.id });
    }
    const step = await saveAndRepublish(env, st, ep, st.timeline as Timeline, `New ${String(input.mood ?? input.style ?? "")} music ${input.sceneNumber ? `under scene ${input.sceneNumber}` : "under the whole episode"}`.replace(/\s+/g, " "));
    if ("done" in step && st.musicAssetId) step.done.data = { ...(step.done.data ?? {}), musicAssetId: st.musicAssetId };
    return step;
  },
});

const changeVoice = defineTool({
  name: "change_voice",
  description: "Recast a character's (or the narrator's) voice: from a description (\"deeper, older, British\") or a TTS voice id. Re-voices that character's lines in the episode on screen and republishes; future episodes use the new voice.",
  schema: z.object({
    characterKey: z.string().describe("bible character key (or name)"),
    voiceDescription: z.string().max(300).optional(),
    voiceId: z.string().max(120).optional(),
    episodeNumber,
  }),
  label: (i) => `Recasting ${i.characterKey}'s voice`,
  run: async (env, input, st) => {
    const prod = env.prod;
    const bible = prod.bible;
    if (!bible) return fail("The cast isn't written yet.");
    const ch = bible.characters.find((c) => c.key === input.characterKey) ?? bible.characters.find((c) => c.name.toLowerCase() === input.characterKey.toLowerCase());
    if (!ch) return fail(`There is no character "${input.characterKey}". Cast: ${bible.characters.map((c) => c.name).join(", ")}.`);
    const tts = await routeAudio(prod, "tts");
    if (!tts) return fail("No text-to-speech model is available right now.");
    if (!st.voiceId) {
      let voiceId = input.voiceId;
      if (!voiceId) {
        const route = await selectRoute(env.userId, tts.model, tts.kind).catch(() => null);
        voiceId = pickVoice(input.voiceDescription ?? ch.voice.description, ch.voice.gender, route?.adapter.info.id ?? "mock", new Set([prod.settings.voiceOverrides[ch.key] ?? prod.castMap[ch.key]?.voiceId ?? ""].filter(Boolean))).id;
      }
      const characters = bible.characters.map((c) => (c.key === ch.key && input.voiceDescription ? { ...c, voice: { ...c.voice, description: input.voiceDescription } } : c));
      env.prod = (await updateProduction(prod.id, { settings: { ...prod.settings, voiceOverrides: { ...prod.settings.voiceOverrides, [ch.key]: voiceId } }, bible: { ...bible, characters } })) ?? prod;
      st.voiceId = voiceId;
    }
    const voiceId = String(st.voiceId);
    const ep = await episodeFor(env, input.episodeNumber);
    if (!ep?.timelineId) return done(`${ch.name} now uses a new voice; new lines will be voiced with it.`, { episodeIndex: ep?.index ?? null, data: { voiceId } });
    const shots = await listShots(ep.id);
    if (!st.gens) {
      const gens: Array<{ shotId: string; line: number; genId: string }> = [];
      for (const s of shots) {
        if (s.status !== "ready" || s.dialogueAssetIds.length !== s.spec.dialogue.length) continue;
        for (const [i, line] of s.spec.dialogue.entries()) {
          if (line.characterKey !== ch.key) continue;
          const genId = await startGeneration(env.job, env.prod, {
            kind: "text-to-speech",
            modelId: tts.model.id,
            key: callKey(env, `tts:${s.id}:${i}:${h(voiceId + line.line)}`),
            shotId: s.id,
            params: { text: line.line, prompt: line.delivery, voiceId, language: bible.language || prod.settings.language },
          });
          gens.push({ shotId: s.id, line: i, genId });
        }
      }
      st.gens = gens;
      if (!gens.length) return done(`${ch.name} now uses a new voice. They have no voiced lines in ${epLabel(prod, ep)}, so future lines will use it.`, { episodeIndex: ep.index, data: { voiceId } });
      return waitStep(2_000);
    }
    const gens = st.gens as Array<{ shotId: string; line: number; genId: string }>;
    if (!st.timeline) {
      const out = await generationOutcomes(gens.map((g) => g.genId));
      if ([...out.values()].some((o) => o.state === "pending")) return waitStep();
      const tl = await getTimelineById(ep.timelineId);
      if (!tl) return fail("The episode's timeline is missing.");
      const timeline = structuredClone(tl.data);
      let replaced = 0;
      for (const g of gens) {
        const o = out.get(g.genId);
        if (o?.state !== "succeeded") continue;
        const audio = (await getAssets(o.assetIds)).find((a) => a.kind === "audio");
        const shot = shots.find((s) => s.id === g.shotId);
        if (!audio || !shot) continue;
        const ids = [...shot.dialogueAssetIds];
        ids[g.line] = audio.id;
        await updateShot(shot.id, { dialogueAssetIds: ids });
        const clipId = `d-${shot.spec.key}-${g.line}`;
        for (const tr of timeline.tracks) {
          for (const c of tr.clips) {
            if (c.type === "audio" && c.shotId === shot.id && (c.id === clipId || c.id.endsWith(`-${clipId}`))) {
              c.assetId = audio.id;
              c.outMs = c.inMs + Math.max(200, audio.durationMs ?? c.outMs - c.inMs);
              replaced++;
            }
          }
        }
      }
      if (!replaced) return fail(`Couldn't re-voice ${ch.name}'s lines (the TTS generations failed or the lines were edited out). The new voice is saved for future lines.`, { episodeIndex: ep.index });
      st.timeline = timeline;
      st.replaced = replaced;
    }
    return saveAndRepublish(env, st, ep, st.timeline as Timeline, `Re-voiced ${Number(st.replaced)} line${Number(st.replaced) === 1 ? "" : "s"} of ${ch.name}`);
  },
});

const addedSceneSchema = z.object({
  heading: z.string(),
  summary: z.string(),
  mood: z.string(),
  shots: z.array(shotSpecSchema),
});

/** Deterministic shots for an added scene (no Claude). */
function mockSceneShots(bible: StoryBible, description: string, seconds: number, sceneIndex: number, narrated: boolean): z.infer<typeof addedSceneSchema> {
  const n = Math.max(1, Math.min(6, Math.round(seconds / 4)));
  const per = Math.max(2, Math.min(10, Math.round((seconds / n) * 10) / 10));
  const visible = bible.characters.filter((c) => c.key !== NARRATOR_KEY);
  const named = visible.filter((c) => new RegExp(`\\b${c.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(description));
  const cast = (named.length ? named : visible.slice(0, 1)).slice(0, 2);
  const loc = bible.locations.find((l) => new RegExp(l.name.split(/\s+/)[0] ?? "", "i").test(description)) ?? bible.locations[0];
  const sizes: ShotSpec["shotSize"][] = ["wide", "medium", "close", "medium_close", "insert", "wide"];
  const moves = ["static", ...CAMERA_MOTIONS.slice(0, 6).map((p) => p.id)];
  const words = description.split(/\s+/);
  const shots: ShotSpec[] = Array.from({ length: n }, (_, i) => {
    const size = sizes[i % sizes.length]!;
    const who = cast.map((c) => `${c.name} (${c.appearance}; wearing ${c.wardrobe})`).join(" and ");
    const maxWords = Math.max(3, Math.floor((150 / 60) * Math.max(0, per - 0.5)));
    return {
      key: `add${sceneIndex + 1}-${i + 1}`,
      sceneIndex,
      durationSec: per,
      shotSize: size,
      cameraMotionId: moves[i % moves.length]!,
      characters: size === "insert" ? [] : cast.map((c) => c.key),
      locationKey: loc?.key ?? "main",
      action: description,
      keyframePrompt: `${size.replace(/_/g, " ")} shot: ${description}. ${size === "insert" ? "Detail of the moment." : who}. In ${loc?.name ?? "the scene"}: ${loc?.description ?? ""}`.trim(),
      videoPrompt: `${description}. Natural, motivated motion; subtle camera move.`,
      dialogue: narrated ? [{ characterKey: NARRATOR_KEY, line: words.slice(i * maxWords, (i + 1) * maxWords).join(" ") || description.split(/[.!?]/)[0]!.slice(0, 120), delivery: "measured" }].filter((l) => l.line.trim().length > 0) : [],
      sfx: [],
      transitionIn: i === 0 ? "dissolve" : "cut",
      continuity: { fromPreviousShot: false },
      needs: size === "wide" ? ["establishing"] : ["character"],
    };
  });
  return { heading: `ADDED SCENE — ${(loc?.name ?? "LOCATION").toUpperCase()}`, summary: description, mood: "as the story needs", shots };
}

const addScene = defineTool({
  name: "add_scene",
  description: "Add a new scene to an episode: plans the shots, films them (keyframe -> video -> voice) and splices them into the cut at a position, then republishes. In an episode that hasn't been cut yet, the shots are added to its shoot.",
  schema: z.object({
    episodeNumber,
    description: z.string().min(3).max(2000).describe("what happens in the scene"),
    targetSeconds: z.number().min(3).max(90).optional(),
    afterShot: z.number().int().min(0).optional().describe("insert after this 1-based position in the current cut (0 = opening; omit = the end)"),
  }),
  label: (i) => `Adding a scene: ${i.description.slice(0, 60)}`,
  run: async (env, input, st) => {
    const prod = env.prod;
    const bible = prod.bible;
    if (!bible) return fail("The story bible isn't ready yet; try again in a moment.");
    const ep = await episodeFor(env, input.episodeNumber);
    if (!ep?.script) return fail("That episode isn't scripted yet; I'll fold the idea in as a note instead — say it again as a story note.");
    if (ep.status === "editing" || ep.status === "rendering") return fail(`${epLabel(prod, ep)} is being cut right now. Ask me again in a minute and I'll add the scene to the finished cut.`, { episodeIndex: ep.index });
    const seconds = input.targetSeconds ?? 10;
    if (!st.shotIds) {
      const sceneIndex = Math.max(-1, ...ep.script.scenes.map((s) => s.index)) + 1;
      const narrated = bible.characters.some((c) => c.key === NARRATOR_KEY);
      let plan: z.infer<typeof addedSceneSchema>;
      if (llmAvailable()) {
        plan = await generateStructured({
          system:
            "You are the screenwriter of an AI-generated production. Write ONE new scene as a short list of shots that fits the existing story bible exactly (same characters, appearance text verbatim, locations, look). Prompts start with the subject, never with style words. Shots are 2-8 seconds.",
          prompt: `STORY BIBLE:\n${JSON.stringify(bible)}\n\nEPISODE ${ep.index + 1} SCRIPT SO FAR:\n${ep.script.synopsis}\nScenes: ${ep.script.scenes.map((s) => `${s.index + 1}. ${s.heading}: ${s.summary}`).join(" | ")}\n\nNEW SCENE (sceneIndex ${sceneIndex}, about ${seconds} seconds total): ${input.description}\n${narrated ? `Narrated production: carry the scene with characterKey "${NARRATOR_KEY}" lines that fit each shot.\n` : ""}Camera motion ids: static, ${CAMERA_MOTIONS.slice(0, 30).map((p) => p.id).join(", ")}. Use shot keys "add${sceneIndex + 1}-N".`,
          schema: addedSceneSchema,
          effort: "medium",
          maxTokens: 12_000,
          signal: env.job.signal,
          model: prod.settings.models.llm || undefined,
        });
      } else plan = mockSceneShots(bible, input.description, seconds, sceneIndex, narrated);
      // Make the plan safe for the pipeline.
      const charKeys = new Set(bible.characters.map((c) => c.key));
      const locKeys = new Set(bible.locations.map((l) => l.key));
      const usedKeys = new Set(ep.script.shots.map((s) => s.key));
      const specs: ShotSpec[] = plan.shots.slice(0, 8).map((s, i) => {
        let key = s.key?.trim() || `add${sceneIndex + 1}-${i + 1}`;
        while (usedKeys.has(key)) key = `${key}x`;
        usedKeys.add(key);
        return {
          ...s,
          key,
          sceneIndex,
          durationSec: Math.max(1, Math.min(20, s.durationSec || 4)),
          cameraMotionId: s.cameraMotionId === "static" || getPreset(s.cameraMotionId) ? s.cameraMotionId : "static",
          characters: s.characters.filter((k) => charKeys.has(k) && k !== NARRATOR_KEY),
          locationKey: locKeys.has(s.locationKey) ? s.locationKey : (bible.locations[0]?.key ?? s.locationKey),
          dialogue: s.dialogue.filter((d) => charKeys.has(d.characterKey)),
          continuity: { ...s.continuity, fromPreviousShot: i > 0 && s.continuity.fromPreviousShot },
        };
      });
      if (!specs.length) return fail("I couldn't plan shots for that scene; try describing it differently.");
      const fresh = (await loadEpisode(ep.id)) ?? ep;
      const script: EpisodeScript = {
        ...fresh.script!,
        scenes: [...fresh.script!.scenes, { index: sceneIndex, heading: plan.heading, locationKey: specs[0]!.locationKey, summary: plan.summary || input.description, mood: plan.mood || "" }],
        shots: [...fresh.script!.shots, ...specs],
      };
      const rows = await listShots(ep.id);
      const base = Math.max(-1, ...rows.map((r) => r.index)) + 1;
      const inserted = await db
        .insert(shotsTable)
        .values(specs.map((spec, i) => ({ id: newId("sht"), productionId: prod.id, episodeId: ep.id, userId: prod.userId, index: base + i, sceneIndex, status: "pending" as const, spec })))
        .returning();
      await updateEpisode(ep.id, { script });
      st.shotIds = inserted.map((r) => r.id);
      st.sceneIndex = sceneIndex;
      st.cutAtStart = !!ep.timelineId && ep.status === "published";
      if (!st.cutAtStart) {
        // Still shooting: the Director films the new shots with the rest and cuts them in.
        if (FINISHED.includes(prod.status) || prod.status === "paused") return done(`Added ${specs.length} shots to ${epLabel(prod, ep)}; they'll be filmed when the production resumes.`, { episodeIndex: ep.index });
        await kickTick(prod.id, env.userId);
        return done(`Added a ${seconds}s scene (${specs.length} shots) to ${epLabel(prod, ep)}; it's being filmed with the rest of the episode.`, { episodeIndex: ep.index, data: { shotIds: st.shotIds } });
      }
      for (const r of inserted) await enqueueShotJob(r, { parentJobId: env.job.job.id });
      await addMessage(prod, { kind: "action", content: `Filming ${inserted.length} new shot${inserted.length === 1 ? "" : "s"} for the added scene.`, data: { episodeId: ep.id } });
      return waitStep(4_000);
    }
    const ids = st.shotIds as string[];
    if (!st.timeline) {
      const rows = (await listShots(ep.id)).filter((s) => ids.includes(s.id));
      if (rows.some((s) => !["ready", "failed", "skipped"].includes(s.status))) return waitStep();
      const ready = rows.filter((s) => s.status === "ready" || s.keyframeAssetId);
      if (!ready.length) return fail("The new shots couldn't be filmed.", { episodeIndex: ep.index });
      const fresh = (await loadEpisode(ep.id)) ?? ep;
      const tl = fresh.timelineId ? await getTimelineById(fresh.timelineId) : null;
      if (!tl) return fail("The episode's timeline is missing.");
      const assetIds = [...new Set(ready.flatMap((s) => [s.finalAssetId, s.keyframeAssetId, ...s.dialogueAssetIds, ...s.sfxAssetIds]).filter((x): x is string => !!x))];
      const assets = new Map((await getAssets(assetIds)).map((a) => [a.id, a]));
      const mini = autoEdit({ prod: env.prod, bible: env.prod.bible ?? bible, script: fresh.script!, episodeIndex: ep.index, shots: ready, assets, music: [], plan: { titleCard: null } });
      st.timeline = spliceTimeline(tl.data, mini, insertionPoint(tl.data, input.afterShot), `sc${Number(st.sceneIndex) + 1}`);
      st.count = ready.length;
    }
    return saveAndRepublish(env, st, ep, st.timeline as Timeline, `Added a ${seconds}s scene (${Number(st.count)} shots)${input.afterShot !== undefined ? ` after shot ${input.afterShot}` : " at the end"}`);
  },
});

const steerStory = defineTool({
  name: "steer_story",
  description: "Give the writers a story note: applies to the next episode (default) or re-plans the remaining unfilmed shots of the episode being made.",
  schema: z.object({ note: z.string().min(2).max(4000), scope: z.enum(["next_episode", "remaining_shots"]).optional() }),
  label: (i) => `Story note: ${i.note.slice(0, 60)}`,
  run: async (env, input) => {
    const prod = env.prod;
    const scope = input.scope ?? "next_episode";
    const row = await addMessage(prod, { role: "user", kind: "steer", content: input.note.trim(), data: { scope, via: "chat", chatMessageId: env.messageId } });
    if (FINISHED.includes(prod.status)) return done(`Noted. The production is ${prod.status}; the note applies if it continues (say "start the next episode").`);
    if (scope === "remaining_shots") {
      const current = (await listEpisodes(prod.id)).find((e) => e.script && e.status !== "published" && e.status !== "failed");
      if (current) {
        await enqueue(JOB.replan, { episodeId: current.id, messageIds: [row.id] }, { userId: env.userId, refType: "episode", refId: current.id, maxAttempts: 2 });
        await kickTick(prod.id, env.userId);
        return done(`Re-planning the unfilmed shots of episode ${current.index + 1} with your note.`, { episodeIndex: current.index });
      }
    }
    await kickTick(prod.id, env.userId);
    return done("I'll write that into the next episode.");
  },
});

const setSeriesOptions = defineTool({
  name: "set_series_options",
  description: `Change how the production continues: mode (one_shot | series | infinite), episode length in seconds, max episodes, quality tier, visual style (applies to new frames and the next episode). Styles: ${STYLES.map((s) => `${s.id} (${s.name})`).join("; ")}.`,
  schema: z.object({
    mode: z.enum(PRODUCTION_MODES).optional(),
    episodeSeconds: z.number().int().min(10).max(1800).optional(),
    maxEpisodes: z.number().int().min(1).max(1000).optional(),
    qualityTier: z.enum(QUALITY_TIERS).optional(),
    styleId: z.string().optional(),
  }),
  label: (i) => `Updating the series (${Object.keys(i).join(", ")})`,
  run: async (env, input) => {
    const prod = (await loadProduction(env.prod.id)) ?? env.prod;
    const patch: Partial<ProductionRow> = {};
    const said: string[] = [];
    if (input.styleId) {
      const style = getStyle(input.styleId);
      if (!style) return fail(`Unknown style "${input.styleId}". Styles: ${STYLES.map((s) => s.id).join(", ")}.`);
      patch.settings = applyStyleToSettings(prod.settings, style.id);
      if (prod.bible) patch.bible = applyStyleToBible(prod.bible, style.id);
      said.push(`style is now ${style.name}${style.pipeline.mode === "stills" ? " (narrated stills, no video model needed)" : ""} from the next episode`);
    }
    if (input.mode && input.mode !== prod.mode) {
      patch.mode = input.mode;
      if (input.mode === "one_shot") patch.maxEpisodes = 1;
      else if (prod.mode === "one_shot") patch.maxEpisodes = input.mode === "series" ? Math.max(input.maxEpisodes ?? 3, (await listEpisodes(prod.id)).length + 1) : null;
      said.push(input.mode === "infinite" ? "it's now an endless series" : input.mode === "series" ? "it's now a series" : "it's now a single film");
    }
    if (input.maxEpisodes && (input.mode ?? prod.mode) !== "one_shot") {
      patch.maxEpisodes = input.maxEpisodes;
      said.push(`up to ${input.maxEpisodes} episodes`);
    }
    if (input.episodeSeconds) {
      patch.targetEpisodeSeconds = input.episodeSeconds;
      said.push(`new episodes run about ${input.episodeSeconds}s`);
    }
    if (input.qualityTier) {
      patch.qualityTier = input.qualityTier;
      said.push(`${input.qualityTier} quality`);
    }
    if (!said.length) return fail("Nothing to change.");
    // A finished production that now has more episodes to make keeps going.
    const resumes = prod.status === "completed" && (patch.mode ?? prod.mode) !== "one_shot";
    if (resumes) {
      patch.status = "producing";
      patch.statusMessage = "Continuing with the next episode";
    }
    await updateProduction(prod.id, patch);
    if (input.styleId) await addMessage(prod, { role: "user", kind: "steer", content: `Switch the visual style to ${getStyle(input.styleId)!.name}: ${getStyle(input.styleId)!.description}`, data: { scope: "next_episode", via: "chat", styleId: input.styleId } });
    if (resumes || !FINISHED.includes(prod.status)) await kickTick(prod.id, env.userId);
    return done(`Done: ${said.join("; ")}${resumes ? ". Starting the next episode now." : "."}`, { data: { styleId: input.styleId } });
  },
});

const control = defineTool({
  name: "control",
  description: "Pause, resume or stop the production, or start the next episode now (turns a finished film into a series when needed).",
  schema: z.object({ action: z.enum(["pause", "resume", "stop", "start_next_episode"]) }),
  label: (i) => ({ pause: "Pausing", resume: "Resuming", stop: "Stopping", start_next_episode: "Starting the next episode" })[i.action],
  run: async (env, input) => {
    const prod = (await loadProduction(env.prod.id)) ?? env.prod;
    switch (input.action) {
      case "pause":
        await pauseProduction(prod.id, env.userId);
        return done("Paused. Shots already rendering will finish; say resume to continue.");
      case "resume":
        await resumeProduction(prod.id, env.userId);
        return done("Resumed.");
      case "stop":
        await stopProduction(prod.id, env.userId);
        return done("Stopped. Everything published so far stays available.");
      case "start_next_episode": {
        if (prod.status === "stopped") return fail("This production was stopped; start a new one to keep going.");
        const eps = await listEpisodes(prod.id);
        const patch: Partial<ProductionRow> = {};
        if (prod.mode === "one_shot") {
          patch.mode = "series";
          patch.maxEpisodes = eps.length + 1;
        } else if (prod.maxEpisodes !== null && eps.length >= prod.maxEpisodes) patch.maxEpisodes = eps.length + 1;
        if (prod.status === "completed" || prod.status === "failed" || prod.status === "paused") {
          patch.status = "producing";
          patch.statusMessage = `Writing episode ${eps.length + 1}`;
          patch.lastError = null;
        }
        if (Object.keys(patch).length) await updateProduction(prod.id, patch);
        await kickTick(prod.id, env.userId);
        return done(`Episode ${eps.length + 1} is on its way — it'll appear on the timeline as it's made.`, { episodeIndex: eps.length });
      }
    }
  },
});

export const CHAT_TOOLS: ChatTool[] = [getProductionState, listModelsTool, generateImage, generateVideo, regenerateShotTool, editEpisode, changeMusic, changeVoice, addScene, steerStory, setSeriesOptions, control];

export function getChatTool(name: string): ChatTool | undefined {
  return CHAT_TOOLS.find((t) => t.name === name);
}
