/**
 * Director (autonomous movie production) schemas. These are both:
 *  - the structured-output contracts for Claude (zodOutputFormat), and
 *  - the JSON stored in productions.bible / episodes.script / shots.spec / shots.qa.
 * Keep field descriptions crisp: they are part of the prompt Claude sees.
 */
import { z } from "zod";
import { ASPECT_RATIOS } from "@/lib/types/generation";

export const PRODUCTION_FORMATS = [
  "short_film",
  "series",
  "music_video",
  "trailer",
  "commercial",
  "documentary",
  "anime",
  "animation",
  "vlog",
  "news",
  "explainer",
  "ugc_ad",
] as const;
export type ProductionFormat = (typeof PRODUCTION_FORMATS)[number];

export const PRODUCTION_MODES = ["one_shot", "series", "infinite"] as const;
export type ProductionMode = (typeof PRODUCTION_MODES)[number];

export const QUALITY_TIERS = ["draft", "standard", "premium"] as const;
export type QualityTier = (typeof QUALITY_TIERS)[number];

export const PRODUCTION_STATUSES = [
  "draft",
  "planning", // writing the story bible
  "casting", // generating character sheets / locations
  "awaiting_approval", // a checkpoint is waiting on the user
  "producing", // generating episode shots
  "editing", // auto-edit + self-review passes
  "publishing", // rendering + appending to the stream
  "paused",
  "completed",
  "stopped",
  "failed",
] as const;
export type ProductionStatus = (typeof PRODUCTION_STATUSES)[number];

export const SHOT_SIZES = [
  "extreme_wide",
  "wide",
  "full",
  "medium_wide",
  "medium",
  "medium_close",
  "close",
  "extreme_close",
  "insert",
  "over_shoulder",
  "pov",
  "aerial",
] as const;

export const SHOT_TRANSITIONS = [
  "cut",
  "match_cut",
  "smash_cut",
  "dissolve",
  "fade_from_black",
  "fade_to_black",
  "whip",
  "wipe",
] as const;

// ---------------------------------------------------------------------------
// Story bible
// ---------------------------------------------------------------------------

export const bibleCharacterSchema = z.object({
  key: z.string().describe("stable slug, e.g. 'mira'"),
  name: z.string(),
  role: z.string().describe("protagonist, antagonist, mentor, narrator ..."),
  appearance: z
    .string()
    .describe(
      "canonical, model-ready visual description reused verbatim in every prompt: age, build, face, hair, skin, distinctive marks",
    ),
  wardrobe: z.string(),
  personality: z.string(),
  voice: z.object({
    description: z.string().describe("timbre, age, accent, pace — used to pick a TTS voice"),
    gender: z.enum(["female", "male", "neutral"]).optional(),
  }),
});
export type BibleCharacter = z.infer<typeof bibleCharacterSchema>;

export const bibleLocationSchema = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string().describe("canonical, model-ready description of the place"),
  timeOfDay: z.string().optional(),
});

export const storyBibleSchema = z.object({
  title: z.string(),
  logline: z.string(),
  genre: z.string(),
  tone: z.string(),
  themes: z.array(z.string()),
  language: z.string().describe("BCP-47 language for dialogue, e.g. en-US"),
  visualStyle: z.object({
    summary: z.string().describe("one paragraph look-book that prefixes every image/video prompt"),
    palette: z.array(z.string()).describe("named colors or hex values"),
    lighting: z.string(),
    camera: z.string().describe("camera language: lenses, movement habits, framing rules"),
    filmStock: z.string().describe("film stock / grain / grade, e.g. 'Kodak 2383 print, soft halation'"),
    negative: z.string().describe("things to avoid in every generation"),
  }),
  characters: z.array(bibleCharacterSchema),
  locations: z.array(bibleLocationSchema),
  music: z.object({
    style: z.string(),
    instrumentation: z.string(),
    mood: z.string(),
    tempoBpm: z.number().optional(),
  }),
  seriesArc: z.object({
    premise: z.string(),
    endless: z.boolean().describe("true when the story is designed to continue indefinitely"),
    plannedEpisodes: z.number().int().optional(),
  }),
  continuityRules: z.array(z.string()),
});
export type StoryBible = z.infer<typeof storyBibleSchema>;

// ---------------------------------------------------------------------------
// Episode script and shots
// ---------------------------------------------------------------------------

export const dialogueLineSchema = z.object({
  characterKey: z.string(),
  line: z.string(),
  delivery: z.string().optional().describe("emotion / performance note"),
});

export const shotSpecSchema = z.object({
  key: z.string().describe("unique within the episode, e.g. 's2-03'"),
  sceneIndex: z.number().int().min(0),
  durationSec: z.number().min(1).max(20),
  shotSize: z.enum(SHOT_SIZES),
  angle: z.enum(["eye_level", "low", "high", "dutch", "overhead", "worms_eye"]).optional(),
  cameraMotionId: z
    .string()
    .describe("id of a camera-motion preset from the provided catalog, or 'static'"),
  lens: z.string().optional().describe("e.g. '24mm anamorphic', '85mm portrait'"),
  characters: z.array(z.string()).describe("bible character keys visible in the shot"),
  locationKey: z.string(),
  action: z.string().describe("what happens, in plain language"),
  keyframePrompt: z
    .string()
    .describe("prompt for the FIRST frame still image; describe composition, subjects, light"),
  videoPrompt: z
    .string()
    .describe("prompt for the video model: motion, performance, camera move, timing"),
  negativePrompt: z.string().optional(),
  dialogue: z.array(dialogueLineSchema),
  sfx: z.array(z.string()),
  ambience: z.string().optional(),
  transitionIn: z.enum(SHOT_TRANSITIONS),
  continuity: z.object({
    fromPreviousShot: z
      .boolean()
      .describe("true = continuous action; start this shot from the previous shot's last frame"),
    notes: z.string().optional(),
  }),
  needs: z
    .array(
      z.enum([
        "dialogue",
        "action",
        "establishing",
        "vfx",
        "product",
        "character",
        "anime",
        "photoreal",
        "text-rendering",
        "long-take",
      ]),
    )
    .describe("used to route the shot to the best video model"),
});
export type ShotSpec = z.infer<typeof shotSpecSchema>;

export const sceneSchema = z.object({
  index: z.number().int().min(0),
  heading: z.string().describe("slugline, e.g. 'EXT. NEON MARKET - NIGHT'"),
  locationKey: z.string(),
  summary: z.string(),
  mood: z.string(),
  musicCue: z.string().optional(),
});

export const episodeScriptSchema = z.object({
  episodeIndex: z.number().int().min(0),
  title: z.string(),
  synopsis: z.string(),
  scenes: z.array(sceneSchema),
  shots: z.array(shotSpecSchema),
  endHook: z.string().describe("what pulls the audience into the next episode"),
  titleCard: z.string().optional(),
});
export type EpisodeScript = z.infer<typeof episodeScriptSchema>;

// ---------------------------------------------------------------------------
// QA + self-editing
// ---------------------------------------------------------------------------

export const qaVerdictSchema = z.object({
  score: z.number().min(0).max(10),
  adherence: z.number().min(0).max(10).describe("matches the shot spec"),
  consistency: z.number().min(0).max(10).describe("characters / location match references"),
  technical: z.number().min(0).max(10).describe("no morphing, extra limbs, flicker, garbled text"),
  issues: z.array(z.string()),
  decision: z.enum(["accept", "retry", "accept_with_trim"]),
  trimStartSec: z.number().min(0).optional(),
  trimEndSec: z.number().min(0).optional(),
  revisedVideoPrompt: z.string().optional(),
  revisedKeyframePrompt: z.string().optional(),
  notes: z.string(),
});
export type QaVerdict = z.infer<typeof qaVerdictSchema>;

export const editChangeSchema = z.object({
  type: z.enum([
    "trim",
    "remove_shot",
    "reorder",
    "regenerate_shot",
    "transition",
    "music_volume",
    "title_card",
  ]),
  shotKey: z.string().optional(),
  trimStartSec: z.number().optional(),
  trimEndSec: z.number().optional(),
  newIndex: z.number().int().optional(),
  transition: z.enum(SHOT_TRANSITIONS).optional(),
  revisedVideoPrompt: z.string().optional(),
  value: z.number().optional(),
  text: z.string().optional(),
  reason: z.string(),
});

export const editReviewSchema = z.object({
  overall: z.number().min(0).max(10),
  pacing: z.string(),
  continuityProblems: z.array(z.string()),
  changes: z.array(editChangeSchema),
  approved: z.boolean().describe("true when the cut is good enough to publish as-is"),
});
export type EditReview = z.infer<typeof editReviewSchema>;

export const episodeSummarySchema = z.object({
  summary: z.string(),
  endHook: z.string(),
  openThreads: z.array(z.string()),
  newFacts: z.array(z.string()),
  characterStates: z.array(z.object({ characterKey: z.string(), state: z.string() })),
});
export type EpisodeSummary = z.infer<typeof episodeSummarySchema>;

/** Long-term memory for continuous / infinite productions (productions.memory). */
export interface StoryMemory {
  episodes: Array<{ index: number; title: string; summary: string; endHook: string }>;
  openThreads: string[];
  facts: string[];
  characterStates: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Production settings + creation input
// ---------------------------------------------------------------------------

export const productionSettingsSchema = z.object({
  models: z
    .object({
      image: z.string().optional(),
      video: z.string().optional(),
      videoDialogue: z.string().optional(),
      tts: z.string().optional(),
      music: z.string().optional(),
      sfx: z.string().optional(),
      lipsync: z.string().optional(),
      llm: z.string().optional(),
    })
    .default({}),
  audio: z
    .object({
      dialogue: z.boolean().default(true),
      music: z.boolean().default(true),
      sfx: z.boolean().default(true),
      subtitles: z.boolean().default(true),
    })
    .default({ dialogue: true, music: true, sfx: true, subtitles: true }),
  qa: z
    .object({
      enabled: z.boolean().default(true),
      maxRetriesPerShot: z.number().int().min(0).max(5).default(2),
      minScore: z.number().min(0).max(10).default(6.5),
    })
    .default({ enabled: true, maxRetriesPerShot: 2, minScore: 6.5 }),
  selfEdit: z
    .object({ enabled: z.boolean().default(true), passes: z.number().int().min(0).max(3).default(1) })
    .default({ enabled: true, passes: 1 }),
  checkpoints: z
    .object({
      approveBible: z.boolean().default(false),
      approveStoryboard: z.boolean().default(false),
      approveCut: z.boolean().default(false),
    })
    .default({ approveBible: false, approveStoryboard: false, approveCut: false }),
  /** Max shots generated in parallel. */
  concurrency: z.number().int().min(1).max(12).default(4),
  language: z.string().default("en-US"),
  /** Visual style id from src/lib/director/styles.ts (look + video/stills pipeline). */
  styleId: z.string().max(64).optional(),
  characterIds: z.array(z.string()).default([]),
  styleReferenceAssetIds: z.array(z.string()).default([]),
  /** bible character key -> TTS voice id */
  voiceOverrides: z.record(z.string(), z.string()).default({}),
  render: z
    .object({
      resolution: z.enum(["720p", "1080p", "2160p"]).default("1080p"),
      fps: z.union([z.literal(24), z.literal(25), z.literal(30)]).default(24),
      burnSubtitles: z.boolean().default(false),
      titleCards: z.boolean().default(true),
    })
    .default({ resolution: "1080p", fps: 24, burnSubtitles: false, titleCards: true }),
});
export type ProductionSettings = z.infer<typeof productionSettingsSchema>;

export const createProductionSchema = z.object({
  prompt: z.string().min(3).max(8000),
  title: z.string().max(200).optional(),
  format: z.enum(PRODUCTION_FORMATS).default("short_film"),
  mode: z.enum(PRODUCTION_MODES).default("one_shot"),
  aspectRatio: z.enum(ASPECT_RATIOS).default("16:9"),
  style: z.string().max(2000).optional(),
  qualityTier: z.enum(QUALITY_TIERS).default("standard"),
  targetEpisodeSeconds: z.number().int().min(10).max(1800).default(60),
  maxEpisodes: z.number().int().min(1).max(1000).nullable().default(null),
  budgetCredits: z.number().int().min(0).nullable().default(null),
  autoApprove: z.boolean().default(true),
  isPublic: z.boolean().default(false),
  /** Follow a storytelling format: a formats.id the user can see, or `builtin:<slug>`. */
  formatId: z.string().max(100).optional(),
  settings: productionSettingsSchema.default(productionSettingsSchema.parse({})),
});
export type CreateProductionInput = z.infer<typeof createProductionSchema>;

/** Steering / control messages from the user to a running production. */
export const steerSchema = z.object({
  message: z.string().min(1).max(4000),
  /** Apply from the next episode (default) or replan the current one. */
  scope: z.enum(["next_episode", "current_episode", "remaining_shots"]).default("next_episode"),
});
