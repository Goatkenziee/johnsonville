import "server-only";
/**
 * Planning calls: Claude when configured (structured outputs), otherwise the
 * deterministic mock planner. Outputs are normalized so later stages can trust keys,
 * durations and preset ids regardless of the source.
 */
import { CAMERA_MOTIONS } from "@/lib/presets";
import {
  editReviewSchema,
  episodeScriptSchema,
  episodeSummarySchema,
  shotSpecSchema,
  storyBibleSchema,
  type EditReview,
  type EpisodeScript,
  type EpisodeSummary,
  type ShotSpec,
  type StoryBible,
  type StoryMemory,
} from "@/lib/director/schema";
import type { ProductionRow } from "@/server/db/schema";
import { generateStructured, llmAvailable, type ImagePart } from "@/server/llm";
import { z } from "zod";
import type { FormatSpec } from "@/lib/director/format";
import { resolveFormat } from "@/server/formats";
import { applyStyleToBible, getStyle, styleFormatOverlay } from "@/lib/director/styles";
import { mockBible, mockReview, mockScript, mockSummary, type LinkedCast } from "./mock-planner";
import {
  EDITOR_SYSTEM,
  REPLAN_SYSTEM,
  SCREENWRITER_SYSTEM,
  SHOWRUNNER_SYSTEM,
  STORY_EDITOR_SYSTEM,
  cameraCatalog,
  formatBrief,
  formatGuidance,
  memoryBlock,
} from "./prompts";

type Prod = Pick<ProductionRow, "prompt" | "title" | "format" | "mode" | "style" | "settings" | "targetEpisodeSeconds" | "maxEpisodes" | "aspectRatio"> & Partial<Pick<ProductionRow, "userId" | "formatId">>;

/** The FormatSpec the production follows (null when none / not visible). Every episode re-resolves it, so series and infinite runs stay in format. */
async function productionFormat(prod: Prod): Promise<FormatSpec | null> {
  const spec = prod.formatId && prod.userId ? ((await resolveFormat(prod.formatId, prod.userId))?.spec ?? null) : null;
  // A visual style can require narration / captions even without a format (narrated stills).
  return styleFormatOverlay(spec, prod.settings.styleId);
}

function llmModel(prod: Pick<ProductionRow, "settings">): string | undefined {
  return prod.settings.models.llm || undefined;
}

// ---------------------------------------------------------------------------
// Bible
// ---------------------------------------------------------------------------

export async function planBible(prod: Prod, ctx: { linked: LinkedCast[]; images: ImagePart[]; signal?: AbortSignal }): Promise<StoryBible> {
  const formatSpec = await productionFormat(prod);
  if (!llmAvailable()) {
    // The default title means "none given": let the planner name the film.
    const userTitle = prod.title && prod.title !== "Untitled production" ? prod.title : null;
    const mock = mockBible({ prompt: prod.prompt, title: userTitle, format: prod.format, mode: prod.mode, style: prod.style, language: prod.settings.language, linked: ctx.linked, maxEpisodes: prod.maxEpisodes, formatSpec });
    return normalizeBible(prod.settings.styleId ? applyStyleToBible(mock, prod.settings.styleId) : mock);
  }
  const lines = [
    `Prompt from the user:\n${prod.prompt}`,
    prod.title && prod.title !== "Untitled production" ? `Working title: ${prod.title}` : null,
    `Format: ${prod.format}. ${formatGuidance(prod.format)}`,
    `Mode: ${prod.mode === "one_shot" ? "a single complete film" : prod.mode === "series" ? `a series of ${prod.maxEpisodes ?? "several"} episodes` : "an endless series that keeps generating new episodes"}`,
    `Episode length: about ${prod.targetEpisodeSeconds} seconds. Aspect ratio ${prod.aspectRatio}.`,
    prod.style ? `Requested visual style: ${prod.style}` : null,
    getStyle(prod.settings.styleId) ? `Visual style preset "${getStyle(prod.settings.styleId)!.name}": ${getStyle(prod.settings.styleId)!.description} The look-book summary must match: ${getStyle(prod.settings.styleId)!.promptPrefix}.` : null,
    formatSpec ? formatBrief(formatSpec, { targetSec: prod.targetEpisodeSeconds, stage: "bible" }) : null,
    `Dialogue language: ${prod.settings.language}`,
    ctx.linked.length ? `Linked cast (must appear with these names and looks):\n${ctx.linked.map((c) => `- ${c.name}: ${c.description}`).join("\n")}` : null,
    ctx.images.length ? "Reference images are attached (style references and cast references); match their look." : null,
  ];
  const bible = await generateStructured({
    system: SHOWRUNNER_SYSTEM,
    prompt: lines.filter(Boolean).join("\n\n"),
    schema: storyBibleSchema,
    images: ctx.images,
    effort: "high",
    maxTokens: 24_000,
    signal: ctx.signal,
    model: llmModel(prod),
  });
  return normalizeBible(bible);
}

function uniqueKey(raw: string, used: Set<string>, fallback: string): string {
  let base =
    raw
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || fallback;
  let key = base;
  for (let i = 2; used.has(key); i++) key = `${base}-${i}`;
  used.add(key);
  base = key;
  return base;
}

export function normalizeBible(bible: StoryBible): StoryBible {
  const charKeys = new Set<string>();
  const locKeys = new Set<string>();
  const characters = bible.characters.slice(0, 8).map((c, i) => ({ ...c, key: uniqueKey(c.key || c.name, charKeys, `char-${i + 1}`) }));
  const locations = (bible.locations.length ? bible.locations : [{ key: "main", name: "Main location", description: bible.logline }])
    .slice(0, 8)
    .map((l, i) => ({ ...l, key: uniqueKey(l.key || l.name, locKeys, `loc-${i + 1}`) }));
  return { ...bible, characters, locations };
}

// ---------------------------------------------------------------------------
// Episode script
// ---------------------------------------------------------------------------

export interface ScriptContext {
  episodeIndex: number;
  memory: StoryMemory;
  steering: string[];
  provisional?: { title: string; synopsis: string; endHook: string } | null;
  signal?: AbortSignal;
}

export async function planEpisode(prod: Prod, bible: StoryBible, ctx: ScriptContext): Promise<EpisodeScript> {
  const target = prod.targetEpisodeSeconds;
  const formatSpec = await productionFormat(prod);
  let script: EpisodeScript;
  if (!llmAvailable()) {
    script = mockScript({ bible, episodeIndex: ctx.episodeIndex, targetSeconds: target, format: prod.format, memory: ctx.memory, steering: ctx.steering, formatSpec });
  } else {
    const avgShot = formatSpec?.visual.shotLengthAvgSec;
    const shotsHint = avgShot
      ? `${Math.max(2, Math.round(target / (avgShot * 1.3)))}-${Math.max(3, Math.round(target / (avgShot * 0.7)))}`
      : `${Math.max(2, Math.round(target / 7))}-${Math.max(3, Math.round(target / 3.5))}`;
    const prompt = [
      `STORY BIBLE (canonical; reuse identity text verbatim):\n${JSON.stringify(bible)}`,
      `STORY MEMORY:\n${memoryBlock(ctx.memory, ctx.provisional)}`,
      ctx.steering.length ? `STEERING NOTES FROM THE PRODUCER (apply them):\n${ctx.steering.map((s) => `- ${s}`).join("\n")}` : null,
      `FORMAT: ${prod.format}. ${formatGuidance(prod.format)}`,
      formatSpec ? formatBrief(formatSpec, { targetSec: target, episodeIndex: ctx.episodeIndex, stage: "script" }) : null,
      `Write episode ${ctx.episodeIndex + 1}${prod.mode === "one_shot" ? " (the complete film)" : prod.maxEpisodes ? ` of ${prod.maxEpisodes}` : ""}. episodeIndex = ${ctx.episodeIndex}.`,
      `TARGET DURATION: ${target} seconds total (sum of shot durations within 10%), roughly ${shotsHint} shots. Aspect ratio ${prod.aspectRatio}.`,
      `Dialogue language: ${prod.settings.language}.`,
      `CAMERA-MOTION CATALOG (cameraMotionId must be one of these ids):\n${cameraCatalog()}`,
    ];
    script = await generateStructured({
      system: SCREENWRITER_SYSTEM,
      prompt: prompt.filter(Boolean).join("\n\n"),
      schema: episodeScriptSchema,
      effort: "high",
      maxTokens: 48_000,
      signal: ctx.signal,
      model: llmModel(prod),
    });
  }
  return normalizeScript(script, bible, ctx.episodeIndex, target);
}

const CAMERA_IDS = () => new Set(["static", ...CAMERA_MOTIONS.map((p) => p.id)]);

/** Fix keys, references, preset ids and durations so the pipeline can trust the script. */
export function normalizeScript(script: EpisodeScript, bible: StoryBible, episodeIndex: number, targetSeconds: number): EpisodeScript {
  const charKeys = new Set(bible.characters.map((c) => c.key));
  const locKeys = bible.locations.map((l) => l.key);
  const cams = CAMERA_IDS();
  const scenes = (script.scenes.length ? script.scenes : [{ index: 0, heading: "SCENE 1", locationKey: locKeys[0]!, summary: script.synopsis, mood: bible.tone }]).map((s, i) => ({
    ...s,
    index: i,
    locationKey: locKeys.includes(s.locationKey) ? s.locationKey : locKeys[0]!,
  }));
  const sceneMap = new Map(script.scenes.map((s, i) => [s.index, i]));
  const usedKeys = new Set<string>();
  let shots: ShotSpec[] = script.shots.slice(0, 120).map((s, i) => {
    const sceneIndex = Math.min(scenes.length - 1, Math.max(0, sceneMap.get(s.sceneIndex) ?? s.sceneIndex));
    const key = uniqueKey(s.key || `s${sceneIndex + 1}-${i + 1}`, usedKeys, `shot-${i + 1}`);
    return {
      ...s,
      key,
      sceneIndex,
      durationSec: Math.min(20, Math.max(1, Number.isFinite(s.durationSec) ? s.durationSec : 5)),
      cameraMotionId: cams.has(s.cameraMotionId) ? s.cameraMotionId : "static",
      characters: s.characters.filter((c) => charKeys.has(c)),
      locationKey: locKeys.includes(s.locationKey) ? s.locationKey : scenes[sceneIndex]!.locationKey,
      dialogue: s.dialogue.filter((d) => charKeys.has(d.characterKey) && d.line.trim()),
      continuity: { ...s.continuity, fromPreviousShot: i > 0 && s.continuity.fromPreviousShot },
      transitionIn: i === 0 && s.transitionIn === "cut" ? "fade_from_black" : s.transitionIn,
    };
  });
  if (!shots.length) throw new Error("The episode script has no shots");
  // Rescale durations when the plan drifts far from the target.
  const total = shots.reduce((a, s) => a + s.durationSec, 0);
  if (targetSeconds > 0 && Math.abs(total - targetSeconds) / targetSeconds > 0.25) {
    const k = targetSeconds / total;
    shots = shots.map((s) => ({ ...s, durationSec: Math.min(20, Math.max(1.5, Math.round(s.durationSec * k * 2) / 2)) }));
  }
  return { ...script, episodeIndex, scenes, shots };
}

// ---------------------------------------------------------------------------
// Re-plan remaining shots (steering with scope remaining_shots)
// ---------------------------------------------------------------------------

const replanSchema = z.object({ shots: z.array(shotSpecSchema) });

export async function replanShots(prod: Prod, bible: StoryBible, remaining: ShotSpec[], note: string, signal?: AbortSignal): Promise<ShotSpec[]> {
  if (!remaining.length) return [];
  if (!llmAvailable()) {
    return remaining.map((s) => ({ ...s, action: `${s.action} (${note})`, videoPrompt: `${s.videoPrompt}. ${note}`, keyframePrompt: `${s.keyframePrompt}. ${note}` }));
  }
  const res = await generateStructured({
    system: REPLAN_SYSTEM,
    prompt: [`STORY BIBLE:\n${JSON.stringify(bible)}`, `PRODUCER NOTE:\n${note}`, `SHOTS TO REVISE (keep their keys):\n${JSON.stringify(remaining)}`, `CAMERA-MOTION CATALOG:\n${cameraCatalog()}`].join("\n\n"),
    schema: replanSchema,
    effort: "high",
    maxTokens: 32_000,
    signal,
    model: llmModel(prod),
  });
  const byKey = new Map(res.shots.map((s) => [s.key, s]));
  const cams = CAMERA_IDS();
  return remaining.map((orig) => {
    const s = byKey.get(orig.key);
    if (!s) return orig;
    return { ...s, key: orig.key, sceneIndex: orig.sceneIndex, cameraMotionId: cams.has(s.cameraMotionId) ? s.cameraMotionId : orig.cameraMotionId, locationKey: orig.locationKey };
  });
}

// ---------------------------------------------------------------------------
// Edit review + summaries
// ---------------------------------------------------------------------------

export async function reviewCut(prod: Prod, args: { edl: string; contactSheet: ImagePart | null; signal?: AbortSignal }): Promise<EditReview> {
  if (!llmAvailable()) return mockReview();
  return generateStructured({
    system: EDITOR_SYSTEM,
    prompt: `EDIT DECISION LIST:\n${args.edl}\n\nReview the cut and return your notes.`,
    schema: editReviewSchema,
    images: args.contactSheet ? [args.contactSheet] : [],
    effort: "medium",
    maxTokens: 12_000,
    signal: args.signal,
    model: llmModel(prod),
  });
}

export async function summarizeEpisode(prod: Prod, bible: StoryBible, script: EpisodeScript, signal?: AbortSignal): Promise<EpisodeSummary> {
  if (!llmAvailable()) return mockSummary(script, bible);
  return generateStructured({
    system: STORY_EDITOR_SYSTEM,
    prompt: `CHARACTERS: ${bible.characters.map((c) => `${c.key} (${c.name})`).join(", ")}\n\nEPISODE SCRIPT:\n${JSON.stringify({ title: script.title, synopsis: script.synopsis, scenes: script.scenes, shots: script.shots.map((s) => ({ key: s.key, action: s.action, dialogue: s.dialogue })), endHook: script.endHook })}`,
    schema: episodeSummarySchema,
    effort: "medium",
    maxTokens: 8_000,
    signal,
    model: llmModel(prod),
  });
}

/** Merge an episode summary into long-term memory (bounded). */
export function mergeMemory(memory: StoryMemory, index: number, title: string, summary: EpisodeSummary): StoryMemory {
  const episodes = [...memory.episodes.filter((e) => e.index !== index), { index, title, summary: summary.summary, endHook: summary.endHook }].sort((a, b) => a.index - b.index);
  const openThreads = [...new Set([...memory.openThreads, ...summary.openThreads])].slice(-30);
  const facts = [...new Set([...memory.facts, ...summary.newFacts])].slice(-60);
  const characterStates = { ...memory.characterStates };
  for (const s of summary.characterStates) characterStates[s.characterKey] = s.state;
  return { episodes: episodes.slice(-200), openThreads, facts, characterStates };
}
