import "server-only";
/**
 * `director.shot`: one shot from spec to an edit-ready clip. Re-entrant state machine:
 *   route -> keyframe -> clip -> QA (retry / revise / fall back / accept best) -> post
 *   (dialogue TTS per line, SFX, lipsync on close dialogue shots) -> last frame -> ready.
 * Audio generations start right after routing so they render in parallel with picture.
 * Progress lives in the shots row (assets) plus the job state (pending generation ids),
 * so a crashed or resumed job continues where it left off.
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { getModel } from "@/lib/models";
import { getPreset } from "@/lib/presets";
import type { QaVerdict, ShotSpec, StoryBible } from "@/lib/director/schema";
import type { InputRef, TaskKind } from "@/lib/types/generation";
import type { AssetRow, EpisodeRow, ProductionRow, ShotRow } from "@/server/db/schema";
import { assetLocalFile, createAssetFromFile, getAsset, getAssets } from "@/server/assets";
import type { JobContext, JobOutcome } from "@/server/jobs";
import { extractFrameAsset, probeFile, runFfmpeg } from "@/server/media";
import { selectRoute } from "@/server/providers/registry";
import { generationOutcomes, startGeneration, type GenOutcome } from "./gen";
import { isFundingError, pauseForFunding } from "./lifecycle";
import { keyframePromptFor, negativePromptFor, sfxPrompt, videoPromptFor } from "./prompts";
import { NARRATOR_KEY } from "@/lib/director/format";
import { isStillsStyle, styleText } from "@/lib/director/styles";
import { qaShot } from "./qa";
import { routeAudio, routeImage, routeVideo, speaksNatively } from "./routing";
import { addMessage, addShotGenerations, listShots, loadEpisode, loadProduction, loadShot, updateShot } from "./store";
import { pickVoice } from "./voices";

export interface ShotJobPayload {
  shotId: string;
  /** "keyframe" stops after the first frame (storyboard approval); default "full". */
  phase?: "keyframe" | "full";
  /** Preferred video model (regenerate with a specific model). */
  modelId?: string | null;
}

interface Candidate {
  assetId: string;
  modelId: string;
  score: number;
  trimStartSec?: number;
  trimEndSec?: number;
  baseTrimMs?: number;
}

interface ShotState {
  base?: number;
  attempt?: number;
  kfGen?: string | null;
  kfTries?: number;
  kfExclude?: string[];
  clipGen?: string | null;
  clipModel?: string | null;
  clipKind?: TaskKind | null;
  clipBaseTrimMs?: number;
  modelFailures?: Record<string, number>;
  excluded?: string[];
  qaRetries?: number;
  fellBack?: boolean;
  revisedVideo?: string | null;
  revisedKeyframe?: string | null;
  candidates?: Candidate[];
  chosen?: Candidate | null;
  audioStarted?: boolean;
  nativeDialogue?: boolean;
  ttsGens?: Array<{ line: number; genId: string | null }>;
  sfxGen?: string | null;
  lipsyncGen?: string | null;
  lipsyncDone?: boolean;
  lipsyncAssetId?: string | null;
}

const POLL_MS = 8_000;
const CLOSE_SIZES: ShotSpec["shotSize"][] = ["close", "medium_close", "extreme_close"];

function h(text: string): string {
  return crypto.createHash("sha1").update(text).digest("hex").slice(0, 12);
}
function seedOf(text: string): number {
  return parseInt(h(text).slice(0, 8), 16) % 2_147_483_647;
}

interface Ctx {
  job: JobContext<ShotJobPayload>;
  prod: ProductionRow;
  bible: StoryBible;
  episode: EpisodeRow;
  shot: ShotRow;
  state: ShotState;
}

function wait(c: Ctx, progress?: number): JobOutcome {
  return { status: "wait", delayMs: POLL_MS, state: c.state as Record<string, unknown>, progress };
}

async function refresh(c: Ctx, patch: Parameters<typeof updateShot>[1]): Promise<void> {
  const row = await updateShot(c.shot.id, patch);
  if (row) c.shot = row;
}

async function outcome(id: string): Promise<GenOutcome> {
  return (await generationOutcomes([id])).get(id)!;
}

/** Cast sheets + location plate + style refs for this shot, up to `max`. */
function referenceInputs(c: Ctx, max: number): Array<{ assetId: string; label: string }> {
  const refs: Array<{ assetId: string; label: string }> = [];
  for (const key of c.shot.spec.characters) {
    const sheet = c.prod.castMap[key]?.sheetAssetId;
    const name = c.bible.characters.find((ch) => ch.key === key)?.name ?? key;
    if (sheet) refs.push({ assetId: sheet, label: `Character sheet: ${name}` });
  }
  const plate = c.prod.locationMap[c.shot.spec.locationKey];
  if (plate) refs.push({ assetId: plate, label: "Location plate" });
  for (const id of c.prod.settings.styleReferenceAssetIds) refs.push({ assetId: id, label: "Style reference" });
  return refs.slice(0, Math.max(0, max));
}

async function previousShot(c: Ctx): Promise<ShotRow | null> {
  if (c.shot.index === 0) return null;
  const all = await listShots(c.shot.episodeId);
  return all.find((s) => s.index === c.shot.index - 1) ?? null;
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

/** Keyframe: chain from the previous shot's last frame, or edit cast sheets + plate. Returns a wait outcome while pending. */
async function stepKeyframe(c: Ctx): Promise<JobOutcome | null> {
  if (c.shot.keyframeAssetId) return null;
  const spec = c.shot.spec;
  // Stills styles never chain frames: every shot is its own illustrated moment.
  if (spec.continuity.fromPreviousShot && !c.state.revisedKeyframe && !isStillsStyle(c.prod.settings)) {
    const prev = await previousShot(c);
    if (prev?.lastFrameAssetId) {
      await refresh(c, { keyframeAssetId: prev.lastFrameAssetId, status: "keyframing" });
      return null;
    }
  }
  if (c.state.kfGen) {
    const o = await outcome(c.state.kfGen);
    if (o.state === "pending") return wait(c, 0.1);
    if (o.state === "succeeded") {
      const assets = await getAssets(o.assetIds);
      const img = assets.find((a) => a.kind === "image");
      if (img) {
        await refresh(c, { keyframeAssetId: img.id });
        c.state.kfGen = null;
        return null;
      }
    }
    // Failed: try the next image model once, then continue without a keyframe.
    const failedModel = c.state.kfExclude?.at(-1);
    c.job.log(`keyframe generation failed${failedModel ? ` on ${failedModel}` : ""}`);
    c.state.kfGen = null;
    if ((c.state.kfTries ?? 0) >= 2) return null;
  }
  const refsAll = referenceInputs(c, 16);
  const choices = await routeImage(c.prod, { withReferences: refsAll.length > 0, exclude: c.state.kfExclude });
  const choice = choices[0];
  if (!choice) return null; // no image model: animate from text
  const maxRefs = choice.model.capabilities.maxReferenceImages ?? 6;
  const refs = choice.kind === "text-to-image" ? [] : refsAll.slice(0, maxRefs);
  const kind: TaskKind = refs.length ? choice.kind : choice.model.kinds.includes("text-to-image") ? "text-to-image" : choice.kind;
  if (kind !== "text-to-image" && !refs.length) return null;
  const prompt = keyframePromptFor(c.bible, spec, { style: styleText(c.prod), revised: c.state.revisedKeyframe });
  const tries = c.state.kfTries ?? 0;
  const key = `${c.shot.id}:kf:${c.state.base}:${tries}:${h(prompt + choice.model.id)}`;
  c.state.kfTries = tries + 1;
  c.state.kfExclude = [...(c.state.kfExclude ?? []), choice.model.id];
  const genId = await startGeneration(c.job, c.prod, {
    kind,
    modelId: choice.model.id,
    key,
    shotId: c.shot.id,
    params: { prompt, aspectRatio: c.prod.aspectRatio as never, negativePrompt: negativePromptFor(c.bible, spec), numOutputs: 1, seed: seedOf(key) },
    inputs: refs.map((r) => ({ role: "reference", assetId: r.assetId }) satisfies InputRef),
  });
  c.state.kfGen = genId;
  await addShotGenerations(c.shot.id, [genId]);
  await refresh(c, { status: "keyframing" });
  return wait(c, 0.1);
}

/** Start dialogue TTS (one generation per line) and SFX right away. */
async function startAudio(c: Ctx): Promise<void> {
  if (c.state.audioStarted) return;
  const spec = c.shot.spec;
  const settings = c.prod.settings;
  const genIds: string[] = [];
  if (settings.audio.dialogue && spec.dialogue.length && !c.state.nativeDialogue) {
    const tts = await routeAudio(c.prod, "tts");
    if (tts) {
      const route = await selectRoute(c.prod.userId, tts.model, tts.kind);
      const provider = route?.adapter.info.id ?? "mock";
      c.state.ttsGens = [];
      for (let i = 0; i < spec.dialogue.length; i++) {
        const line = spec.dialogue[i]!;
        const ch = c.bible.characters.find((x) => x.key === line.characterKey);
        const voiceId = settings.voiceOverrides[line.characterKey] ?? c.prod.castMap[line.characterKey]?.voiceId ?? pickVoice(ch?.voice.description ?? "", ch?.voice.gender, provider).id;
        const key = `${c.shot.id}:tts:${h(`${line.line}|${voiceId}|${tts.model.id}|${line.delivery ?? ""}`)}`;
        try {
          const genId = await startGeneration(c.job, c.prod, {
            kind: "text-to-speech",
            modelId: tts.model.id,
            key,
            shotId: c.shot.id,
            params: { text: line.line, prompt: line.delivery ? `${line.delivery}` : undefined, voiceId, language: c.bible.language || settings.language },
          });
          c.state.ttsGens.push({ line: i, genId });
          genIds.push(genId);
        } catch (err) {
          if (isFundingError(err)) throw err;
          c.job.log(`TTS for line ${i} could not start`, err instanceof Error ? err.message : err);
          c.state.ttsGens.push({ line: i, genId: null });
        }
      }
    }
  }
  const sfxText = sfxPrompt(spec);
  const videoModel = c.state.clipModel ? getModel(c.state.clipModel) : undefined;
  if (settings.audio.sfx && sfxText && !videoModel?.capabilities.nativeAudio) {
    const sfx = await routeAudio(c.prod, "sfx");
    if (sfx && sfx.kind === "sound-effect") {
      try {
        const key = `${c.shot.id}:sfx:${h(`${sfxText}|${spec.durationSec}|${sfx.model.id}`)}`;
        c.state.sfxGen = await startGeneration(c.job, c.prod, {
          kind: "sound-effect",
          modelId: sfx.model.id,
          key,
          shotId: c.shot.id,
          params: { prompt: sfxText, durationSec: Math.max(1, Math.ceil(spec.durationSec)) },
        });
        genIds.push(c.state.sfxGen);
      } catch (err) {
        if (isFundingError(err)) throw err;
        c.job.log("SFX could not start", err instanceof Error ? err.message : err);
      }
    }
  }
  if (genIds.length) await addShotGenerations(c.shot.id, genIds);
  c.state.audioStarted = true;
}

/** Choose the video model (honors settings / regenerate preference / exclusions). */
async function chooseVideoModel(c: Ctx): Promise<{ modelId: string; kind: TaskKind } | null> {
  const prev = c.shot.spec.continuity.fromPreviousShot ? await previousShot(c) : null;
  const choices = await routeVideo(c.prod, c.shot.spec, {
    hasKeyframe: !!c.shot.keyframeAssetId,
    hasReferences: referenceInputs(c, 4).length > 0,
    extendFromPrevious: !!prev?.finalAssetId && prev.status === "ready",
    exclude: c.state.excluded,
    preferModelId: c.job.payload.modelId,
  });
  const choice = choices[0];
  return choice ? { modelId: choice.model.id, kind: choice.kind } : null;
}

async function stepClip(c: Ctx): Promise<JobOutcome | null> {
  if (c.state.clipGen) {
    const o = await outcome(c.state.clipGen);
    if (o.state === "pending") return wait(c, 0.3 + 0.3 * o.progress);
    const modelId = c.state.clipModel!;
    c.state.clipGen = null;
    if (o.state === "succeeded") {
      const assets = await getAssets(o.assetIds);
      const vid = assets.find((a) => a.kind === "video");
      if (vid) {
        await refresh(c, { clipAssetId: vid.id, modelId, status: "reviewing" });
        return null;
      }
    }
    const error = o.state === "failed" ? o.error : "no video output";
    const failures = { ...(c.state.modelFailures ?? {}) };
    failures[modelId] = (failures[modelId] ?? 0) + 1;
    c.state.modelFailures = failures;
    if (failures[modelId]! >= 2) {
      c.state.excluded = [...new Set([...(c.state.excluded ?? []), modelId])];
      c.state.clipModel = null;
      await addMessage(c.prod, { kind: "action", content: `Shot ${c.shot.spec.key}: ${getModel(modelId)?.name ?? modelId} failed twice (${error}); switching models.`, data: { shotId: c.shot.id } });
    }
  }
  if (!c.state.clipModel) {
    const chosen = await chooseVideoModel(c);
    if (!chosen) return failShot(c, (c.state.candidates?.length ?? 0) ? null : "No video model is available for this shot");
    c.state.clipModel = chosen.modelId;
    c.state.clipKind = chosen.kind;
  }
  const model = getModel(c.state.clipModel)!;
  let kind = c.state.clipKind ?? "text-to-video";
  if (!model.kinds.includes(kind)) kind = model.kinds.includes("image-to-video") && c.shot.keyframeAssetId ? "image-to-video" : "text-to-video";
  const spec = c.shot.spec;
  // Dialogue audio was decided when the first model was routed (TTS already started or not).
  const nativeDialogue = !!c.state.nativeDialogue && (await speaksNatively(c.prod.userId, model, kind));
  if (c.state.nativeDialogue && !nativeDialogue) {
    // Fell back to a model that can't speak: voice the lines with TTS on the next run.
    c.state.nativeDialogue = false;
    c.state.audioStarted = false;
  }
  const inputs: InputRef[] = [];
  let baseTrimMs = 0;
  if (kind === "extend-video") {
    const prev = await previousShot(c);
    const src = prev?.finalAssetId ? await getAsset(prev.finalAssetId) : null;
    if (src) {
      inputs.push({ role: "source_video", assetId: src.id });
      baseTrimMs = src.durationMs ?? 0;
    } else kind = c.shot.keyframeAssetId && model.kinds.includes("image-to-video") ? "image-to-video" : "text-to-video";
  }
  if ((kind === "image-to-video" || kind === "frames-to-video") && c.shot.keyframeAssetId) inputs.push({ role: "start_frame", assetId: c.shot.keyframeAssetId });
  if (kind === "image-to-video" && !c.shot.keyframeAssetId) kind = "text-to-video";
  if (kind === "reference-to-video") {
    const max = model.capabilities.maxReferenceImages ?? 4;
    for (const r of referenceInputs(c, max)) inputs.push({ role: "reference", assetId: r.assetId });
    if (!inputs.length) kind = "text-to-video";
  }
  const prompt = videoPromptFor(c.bible, spec, { style: styleText(c.prod), revised: c.state.revisedVideo, nativeDialogue });
  const attempt = c.state.attempt ?? 0;
  const key = `${c.shot.id}:clip:${(c.state.base ?? 0) + attempt}:${h(prompt + model.id + kind)}`;
  // Generate slightly long (handles for trims / transitions).
  const durationSec = Math.min(20, Math.ceil(spec.durationSec + 0.5));
  const genId = await startGeneration(c.job, c.prod, {
    kind,
    modelId: model.id,
    key,
    shotId: c.shot.id,
    priority: 6,
    params: {
      prompt,
      negativePrompt: model.capabilities.supportsNegativePrompt ? negativePromptFor(c.bible, spec) : undefined,
      aspectRatio: c.prod.aspectRatio as never,
      durationSec,
      // createGeneration expands the preset into the prompt (and native camera params).
      cameraMotionId: getPreset(spec.cameraMotionId) ? spec.cameraMotionId : undefined,
      audio: !!model.capabilities.nativeAudio && (nativeDialogue || c.prod.settings.audio.sfx),
      seed: seedOf(key),
    },
    inputs,
  });
  c.state.clipGen = genId;
  c.state.clipBaseTrimMs = baseTrimMs;
  c.state.attempt = attempt + 1;
  await addShotGenerations(c.shot.id, [genId]);
  await refresh(c, { status: "animating", modelId: model.id, attempts: (c.state.base ?? 0) + attempt + 1 });
  return wait(c, 0.3);
}

async function failShot(c: Ctx, error: string | null): Promise<JobOutcome> {
  if (!error && c.state.candidates?.length) {
    // Out of models but we have takes: accept the best one.
    c.state.chosen = [...c.state.candidates].sort((a, b) => b.score - a.score)[0]!;
    return { status: "wait", delayMs: 250, state: c.state as Record<string, unknown> };
  }
  await refresh(c, { status: "failed", error: error ?? "Shot failed" });
  await addMessage(c.prod, { kind: "error", content: `Shot ${c.shot.spec.key} failed: ${error ?? "unknown error"}. The editor will cover it.`, data: { shotId: c.shot.id } });
  return { status: "done", result: { failed: true } };
}

async function stepQa(c: Ctx): Promise<JobOutcome | null> {
  if (c.state.chosen) return null;
  const clip = c.shot.clipAssetId ? await getAsset(c.shot.clipAssetId) : null;
  if (!clip) {
    c.state.clipGen = null;
    return { status: "wait", delayMs: 250, state: c.state as Record<string, unknown> };
  }
  // A clip already judged (crash replay) keeps its verdict.
  const judged = c.state.candidates?.find((k) => k.assetId === clip.id);
  let verdict: QaVerdict;
  if (judged) {
    verdict = c.shot.qa.at(-1) ?? { score: judged.score, adherence: 7, consistency: 7, technical: 7, issues: [], decision: "accept", notes: "replayed" };
  } else {
    await refresh(c, { status: "reviewing" });
    verdict = await qaShot({
      prod: c.prod,
      bible: c.bible,
      spec: c.shot.spec,
      clip,
      keyframeAssetId: c.shot.keyframeAssetId,
      references: referenceInputs(c, 4),
      attempt: (c.state.attempt ?? 1) - 1,
      videoPrompt: c.state.revisedVideo ?? c.shot.spec.videoPrompt,
      signal: c.job.signal,
    });
    const cand: Candidate = {
      assetId: clip.id,
      modelId: c.shot.modelId ?? c.state.clipModel ?? "",
      score: verdict.score,
      trimStartSec: verdict.trimStartSec,
      trimEndSec: verdict.trimEndSec,
      baseTrimMs: c.state.clipBaseTrimMs ?? 0,
    };
    c.state.candidates = [...(c.state.candidates ?? []), cand];
    await refresh(c, { qa: [...c.shot.qa, verdict] });
    await c.job.saveState(c.state as Record<string, unknown>);
  }
  const current = c.state.candidates!.find((k) => k.assetId === clip.id)!;
  if (verdict.decision !== "retry") {
    c.state.chosen = current;
    return null;
  }
  const maxRetries = c.prod.settings.qa.maxRetriesPerShot;
  const retries = c.state.qaRetries ?? 0;
  if (retries < maxRetries) {
    c.state.qaRetries = retries + 1;
    c.state.revisedVideo = verdict.revisedVideoPrompt?.trim() || c.state.revisedVideo || null;
    if (verdict.revisedKeyframePrompt?.trim() && !c.shot.spec.continuity.fromPreviousShot) {
      c.state.revisedKeyframe = verdict.revisedKeyframePrompt.trim();
      c.state.kfTries = 0;
      c.state.kfExclude = [];
      await refresh(c, { keyframeAssetId: null });
    }
    await addMessage(c.prod, {
      kind: "action",
      content: `Shot ${c.shot.spec.key} take ${c.state.attempt ?? 1} scored ${verdict.score.toFixed(1)}/10 (${verdict.issues.slice(0, 2).join("; ") || verdict.notes}). Reshooting with a revised prompt.`,
      data: { shotId: c.shot.id, verdict },
    });
    await refresh(c, { clipAssetId: null });
    return { status: "wait", delayMs: 250, state: c.state as Record<string, unknown> };
  }
  if (!c.state.fellBack) {
    c.state.fellBack = true;
    const current = c.state.clipModel;
    c.state.excluded = [...new Set([...(c.state.excluded ?? []), ...(current ? [current] : [])])];
    const next = await chooseVideoModel(c);
    if (next) {
      c.state.clipModel = next.modelId;
      c.state.clipKind = next.kind;
      await addMessage(c.prod, { kind: "action", content: `Shot ${c.shot.spec.key}: trying a different model (${getModel(next.modelId)?.name ?? next.modelId}) after ${retries + 1} weak takes.`, data: { shotId: c.shot.id } });
      await refresh(c, { clipAssetId: null });
      return { status: "wait", delayMs: 250, state: c.state as Record<string, unknown> };
    }
  }
  c.state.chosen = [...c.state.candidates!].sort((a, b) => b.score - a.score)[0]!;
  await addMessage(c.prod, { kind: "action", content: `Shot ${c.shot.spec.key}: keeping the best of ${c.state.candidates!.length} takes (${c.state.chosen.score.toFixed(1)}/10).`, data: { shotId: c.shot.id } });
  return null;
}

/** Concatenate several audio assets into one derived asset (multi-line lipsync driver). */
async function concatAudio(c: Ctx, assets: AssetRow[]): Promise<AssetRow> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "everreel-dlg-"));
  const locals = await Promise.all(assets.map((a) => assetLocalFile(a)));
  try {
    const out = path.join(dir, "dialogue.m4a");
    const args: string[] = ["-y"];
    for (const l of locals) args.push("-i", l.path);
    const parts = locals.map((_, i) => `[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo,apad=pad_dur=0.25[a${i}]`).join(";");
    args.push("-filter_complex", `${parts};${locals.map((_, i) => `[a${i}]`).join("")}concat=n=${locals.length}:v=0:a=1[out]`, "-map", "[out]", "-c:a", "aac", "-b:a", "192k", out);
    await runFfmpeg(args, { signal: c.job.signal });
    const probe = await probeFile(out);
    return await createAssetFromFile(out, {
      userId: c.prod.userId,
      kind: "audio",
      mime: "audio/mp4",
      source: "derived",
      productionId: c.prod.id,
      durationMs: probe.durationMs,
      metadata: { derivedFrom: assets.map((a) => a.id), purpose: "lipsync-driver" },
    });
  } finally {
    await Promise.all(locals.map((l) => l.cleanup().catch(() => {})));
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function stepPost(c: Ctx): Promise<JobOutcome | null> {
  const chosen = c.state.chosen!;
  if (c.shot.status !== "post") await refresh(c, { status: "post", clipAssetId: chosen.assetId, modelId: chosen.modelId || c.shot.modelId });
  // Audio generations.
  const ids = [...(c.state.ttsGens ?? []).map((t) => t.genId).filter((x): x is string => !!x), ...(c.state.sfxGen ? [c.state.sfxGen] : [])];
  const outcomes = await generationOutcomes(ids);
  if ([...outcomes.values()].some((o) => o.state === "pending")) return wait(c, 0.85);
  const dialogueIds: string[] = [];
  for (const t of c.state.ttsGens ?? []) {
    const o = t.genId ? outcomes.get(t.genId) : undefined;
    if (o?.state === "succeeded") {
      const assets = await getAssets(o.assetIds);
      const audio = assets.find((a) => a.kind === "audio");
      if (audio) dialogueIds.push(audio.id);
    } else if (t.genId) c.job.log(`dialogue line ${t.line} failed`, o?.state === "failed" ? o.error : undefined);
  }
  let sfxIds: string[] = [];
  if (c.state.sfxGen) {
    const o = outcomes.get(c.state.sfxGen);
    if (o?.state === "succeeded") sfxIds = (await getAssets(o.assetIds)).filter((a) => a.kind === "audio").map((a) => a.id);
  }
  // Lipsync for close dialogue shots on models without native dialogue.
  let finalId = chosen.assetId;
  const spec = c.shot.spec;
  const speakers = new Set(spec.dialogue.map((d) => d.characterKey));
  const eligible = !c.state.nativeDialogue && dialogueIds.length > 0 && dialogueIds.length === spec.dialogue.length && speakers.size === 1 && CLOSE_SIZES.includes(spec.shotSize) && spec.characters.includes([...speakers][0]!);
  if (eligible && !c.state.lipsyncDone) {
    if (!c.state.lipsyncGen) {
      const lip = await routeAudio(c.prod, "lipsync");
      if (!lip) c.state.lipsyncDone = true;
      else {
        const audios = await getAssets(dialogueIds);
        const ordered = dialogueIds.map((id) => audios.find((a) => a.id === id)).filter((a): a is AssetRow => !!a);
        const driver = ordered.length === 1 ? ordered[0]! : await concatAudio(c, ordered);
        const key = `${c.shot.id}:lip:${h(chosen.assetId + driver.id + lip.model.id)}`;
        c.state.lipsyncGen = await startGeneration(c.job, c.prod, {
          kind: "lipsync",
          modelId: lip.model.id,
          key,
          shotId: c.shot.id,
          params: { prompt: spec.dialogue.map((d) => d.line).join(" ") },
          inputs: [
            { role: "source_video", assetId: chosen.assetId },
            { role: "source_audio", assetId: driver.id },
          ],
        });
        await addShotGenerations(c.shot.id, [c.state.lipsyncGen]);
        return wait(c, 0.9);
      }
    } else {
      const o = await outcome(c.state.lipsyncGen);
      if (o.state === "pending") return wait(c, 0.9);
      c.state.lipsyncDone = true;
      if (o.state === "succeeded") c.state.lipsyncAssetId = (await getAssets(o.assetIds)).find((a) => a.kind === "video")?.id ?? null;
      else c.job.log("lipsync failed; keeping the original clip", o.error);
    }
  }
  if (c.state.lipsyncAssetId) finalId = c.state.lipsyncAssetId;

  const final = await getAsset(finalId);
  if (!final) return failShot(c, "The final clip asset disappeared");
  let durationMs = final.durationMs;
  if (!durationMs) {
    const local = await assetLocalFile(final);
    try {
      durationMs = (await probeFile(local.path)).durationMs;
    } finally {
      await local.cleanup().catch(() => {});
    }
  }
  const lipsynced = finalId !== chosen.assetId;
  const baseTrim = lipsynced ? 0 : (chosen.baseTrimMs ?? 0);
  const trimIn = lipsynced ? 0 : Math.round(baseTrim + (chosen.trimStartSec ?? 0) * 1000);
  const trimOutFromEnd = lipsynced ? 0 : Math.round((chosen.trimEndSec ?? 0) * 1000);
  const total = durationMs ?? Math.round(spec.durationSec * 1000);
  const trimOut = Math.max(trimIn + 500, total - trimOutFromEnd);
  let lastFrame: AssetRow | null = null;
  try {
    lastFrame = await extractFrameAsset(final, "last");
  } catch (err) {
    c.job.log("last frame extraction failed", err instanceof Error ? err.message : err);
  }
  await refresh(c, {
    status: "ready",
    finalAssetId: final.id,
    clipAssetId: chosen.assetId,
    lastFrameAssetId: lastFrame?.id ?? null,
    dialogueAssetIds: dialogueIds,
    sfxAssetIds: sfxIds,
    durationMs: total,
    trimInMs: trimIn > 0 ? Math.min(trimIn, total - 500) : null,
    trimOutMs: trimOut < total ? trimOut : null,
    error: null,
  });
  return { status: "done", result: { finalAssetId: final.id } };
}

/**
 * Stills pipeline (narrated slow-edit styles): the keyframe IS the shot. No video model, no
 * QA; narration / dialogue TTS and SFX are still produced and the editor animates the still
 * with a Ken Burns move timed to the narration.
 */
async function stepStills(c: Ctx): Promise<JobOutcome> {
  if (!c.shot.keyframeAssetId) return failShot(c, "No image model could draw this shot");
  await startAudio(c);
  const ids = [...(c.state.ttsGens ?? []).map((t) => t.genId).filter((x): x is string => !!x), ...(c.state.sfxGen ? [c.state.sfxGen] : [])];
  const outcomes = await generationOutcomes(ids);
  if ([...outcomes.values()].some((o) => o.state === "pending")) {
    if (c.shot.status !== "post") await refresh(c, { status: "post" });
    return wait(c, 0.7);
  }
  const dialogueIds: string[] = [];
  for (const t of c.state.ttsGens ?? []) {
    const o = t.genId ? outcomes.get(t.genId) : undefined;
    if (o?.state !== "succeeded") continue;
    const audio = (await getAssets(o.assetIds)).find((a) => a.kind === "audio");
    if (audio) dialogueIds.push(audio.id);
  }
  let sfxIds: string[] = [];
  const sfx = c.state.sfxGen ? outcomes.get(c.state.sfxGen) : undefined;
  if (sfx?.state === "succeeded") sfxIds = (await getAssets(sfx.assetIds)).filter((a) => a.kind === "audio").map((a) => a.id);
  // The still holds for the planned duration or as long as its narration needs.
  const audio = await getAssets(dialogueIds);
  const speechMs = audio.reduce((a, x) => a + (x.durationMs ?? 0), 0) + (audio.length ? 300 + 250 * audio.length : 0);
  const durationMs = Math.max(Math.round(c.shot.spec.durationSec * 1000), speechMs);
  await refresh(c, {
    status: "ready",
    finalAssetId: c.shot.keyframeAssetId,
    clipAssetId: null,
    lastFrameAssetId: null,
    dialogueAssetIds: dialogueIds,
    sfxAssetIds: sfxIds,
    durationMs,
    trimInMs: null,
    trimOutMs: null,
    error: null,
  });
  return { status: "done", result: { finalAssetId: c.shot.keyframeAssetId, stills: true } };
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export async function runShotJob(job: JobContext<ShotJobPayload>): Promise<JobOutcome> {
  const shot = await loadShot(job.payload.shotId);
  if (!shot) return { status: "done", result: { missing: true } };
  const prod = await loadProduction(shot.productionId);
  if (!prod || prod.status === "stopped" || prod.status === "failed") return { status: "done", result: { skipped: true } };
  if (!prod.bible) return { status: "fail", error: "The production has no story bible yet", retryable: false };
  const episode = await loadEpisode(shot.episodeId);
  if (!episode) return { status: "done", result: { missing: true } };
  const phase = job.payload.phase ?? "full";
  if (phase === "full" && shot.status === "ready" && Object.keys(job.state).length === 0) return { status: "done", result: { alreadyReady: true } };
  if (shot.status === "skipped") return { status: "done", result: { skipped: true } };

  const state = { ...(job.state as ShotState) };
  if (state.base === undefined) state.base = shot.attempts;
  const c: Ctx = { job, prod, bible: prod.bible, episode, shot, state };
  try {
    let out = await stepKeyframe(c);
    if (out) return out;
    if (phase === "keyframe") {
      if (c.shot.status !== "keyframing") await refresh(c, { status: "keyframing" });
      return { status: "done", result: { keyframeAssetId: c.shot.keyframeAssetId } };
    }
    if (isStillsStyle(prod.settings)) return await stepStills(c);
    if (!c.state.chosen) {
      if (!c.state.clipModel) {
        const chosen = await chooseVideoModel(c);
        if (!chosen) return failShot(c, "No video model is available for this shot");
        c.state.clipModel = chosen.modelId;
        c.state.clipKind = chosen.kind;
        const m = getModel(chosen.modelId);
        c.state.nativeDialogue = !!m && c.shot.spec.dialogue.length > 0 && !c.shot.spec.dialogue.some((d) => d.characterKey === NARRATOR_KEY) && prod.settings.audio.dialogue && (await speaksNatively(prod.userId, m, chosen.kind));
      }
      await startAudio(c);
      if (!c.shot.clipAssetId || c.state.clipGen) {
        out = await stepClip(c);
        if (out) return out;
      }
      out = await stepQa(c);
      if (out) return out;
    }
    return (await stepPost(c)) ?? wait(c);
  } catch (err) {
    if (isFundingError(err)) {
      await pauseForFunding(prod, err);
      return { status: "done", result: { paused: true } };
    }
    throw err;
  }
}

export async function onShotFinalFailure(job: JobContext<ShotJobPayload>, error: string): Promise<void> {
  const shot = await loadShot(job.payload.shotId);
  if (!shot || shot.status === "ready") return;
  await updateShot(shot.id, { status: "failed", error });
  const prod = await loadProduction(shot.productionId);
  if (prod) await addMessage(prod, { kind: "error", content: `Shot ${shot.spec.key} failed: ${error}`, data: { shotId: shot.id } });
}
