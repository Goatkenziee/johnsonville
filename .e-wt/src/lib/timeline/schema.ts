/**
 * Timeline (edit decision list) schema. One JSON document fully describes an edit:
 * the auto-editor produces it, the browser timeline editor mutates it, and the FFmpeg
 * renderer (src/server/editor) turns it into a finished video. Times are integers in ms.
 */
import { z } from "zod";

export const TRANSITIONS = [
  "cut",
  "fade", // dip to black
  "fadewhite",
  "dissolve",
  "wipeleft",
  "wiperight",
  "slideleft",
  "slideright",
  "circleopen",
  "circleclose",
  "radial",
  "smoothleft",
  "smoothright",
  "zoomin",
  "pixelize",
  "hblur",
  "whip", // fast directional blur, implemented via xfade 'hblur'/'slide' combo
] as const;
export type TransitionType = (typeof TRANSITIONS)[number];

export const transitionSchema = z.object({
  type: z.enum(TRANSITIONS),
  durationMs: z.number().int().min(0).max(5000).default(500),
});
export type Transition = z.infer<typeof transitionSchema>;

/** Per-clip grade. Omitted fields mean "neutral" (0 / 1). */
const colorSchema = z.object({
  brightness: z.number().min(-1).max(1).optional(),
  contrast: z.number().min(0).max(3).optional(),
  saturation: z.number().min(0).max(3).optional(),
  gamma: z.number().min(0.1).max(10).optional(),
  temperature: z.number().min(-1).max(1).optional(), // -1 cool .. +1 warm
  lut: z.string().optional(), // id of a bundled .cube LUT
});

const clipBase = {
  id: z.string(),
  /** Position on the timeline. */
  startMs: z.number().int().min(0),
  /** Optional label (shot key, line, cue). */
  label: z.string().optional(),
  /** Director shot id this clip came from (enables "regenerate shot" from the editor). */
  shotId: z.string().optional(),
};

export const videoClipSchema = z.object({
  ...clipBase,
  type: z.literal("video"),
  assetId: z.string(),
  /** Source trim (ms into the source media). */
  inMs: z.number().int().min(0).default(0),
  outMs: z.number().int().min(1),
  speed: z.number().min(0.25).max(4).default(1),
  volume: z.number().min(0).max(2).default(1),
  /** Keep the clip's own audio (e.g. native dialogue from Veo/Sora). */
  useSourceAudio: z.boolean().default(true),
  fit: z.enum(["cover", "contain"]).default("cover"),
  transitionIn: transitionSchema.optional(),
  color: colorSchema.optional(),
});

export const imageClipSchema = z.object({
  ...clipBase,
  type: z.literal("image"),
  assetId: z.string(),
  durationMs: z.number().int().min(100),
  fit: z.enum(["cover", "contain"]).default("cover"),
  /** Ken Burns move for stills. */
  motion: z
    .enum(["none", "zoom_in", "zoom_out", "pan_left", "pan_right", "pan_up", "pan_down"])
    .default("zoom_in"),
  transitionIn: transitionSchema.optional(),
  color: colorSchema.optional(),
});

export const audioClipSchema = z.object({
  ...clipBase,
  type: z.literal("audio"),
  assetId: z.string(),
  inMs: z.number().int().min(0).default(0),
  outMs: z.number().int().min(1),
  volume: z.number().min(0).max(2).default(1),
  fadeInMs: z.number().int().min(0).default(0),
  fadeOutMs: z.number().int().min(0).default(0),
  role: z.enum(["dialogue", "music", "sfx", "ambience", "voiceover"]).default("sfx"),
});

export const subtitleClipSchema = z.object({
  ...clipBase,
  type: z.literal("subtitle"),
  endMs: z.number().int().min(1),
  text: z.string(),
  speaker: z.string().optional(),
});

export const textClipSchema = z.object({
  ...clipBase,
  type: z.literal("text"),
  endMs: z.number().int().min(1),
  text: z.string(),
  style: z.enum(["title", "subtitle-card", "lower-third", "credits", "chapter"]).default("title"),
  position: z.enum(["center", "top", "bottom", "lower-left"]).default("center"),
});

export const clipSchema = z.discriminatedUnion("type", [
  videoClipSchema,
  imageClipSchema,
  audioClipSchema,
  subtitleClipSchema,
  textClipSchema,
]);
export type Clip = z.infer<typeof clipSchema>;
export type VideoClip = z.infer<typeof videoClipSchema>;
export type ImageClip = z.infer<typeof imageClipSchema>;
export type AudioClip = z.infer<typeof audioClipSchema>;
export type SubtitleClip = z.infer<typeof subtitleClipSchema>;
export type TextClip = z.infer<typeof textClipSchema>;

export const TRACK_TYPES = ["video", "audio", "subtitle", "text"] as const;

export const trackSchema = z.object({
  id: z.string(),
  type: z.enum(TRACK_TYPES),
  name: z.string(),
  muted: z.boolean().default(false),
  locked: z.boolean().default(false),
  volume: z.number().min(0).max(2).default(1),
  /** For audio tracks: duck this track under the dialogue bus (sidechain). */
  duckUnderDialogue: z.boolean().default(false),
  clips: z.array(clipSchema),
});
export type Track = z.infer<typeof trackSchema>;

export const timelineSchema = z.object({
  version: z.literal(1).default(1),
  width: z.number().int().min(64).max(7680),
  height: z.number().int().min(64).max(7680),
  fps: z.number().min(12).max(60).default(24),
  /** Background color for letterboxing / gaps. */
  background: z.string().default("#000000"),
  tracks: z.array(trackSchema),
  markers: z
    .array(z.object({ atMs: z.number().int().min(0), label: z.string() }))
    .default([]),
});
export type Timeline = z.infer<typeof timelineSchema>;

export const renderSettingsSchema = z.object({
  resolution: z.enum(["480p", "720p", "1080p", "1440p", "2160p"]).default("1080p"),
  format: z.enum(["mp4", "webm", "mov"]).default("mp4"),
  burnSubtitles: z.boolean().default(false),
  /** Also emit a sidecar .srt / .vtt asset. */
  sidecarSubtitles: z.boolean().default(true),
  loudnessTarget: z.number().min(-30).max(-5).default(-14), // LUFS
  /** Fast low-quality preview render. */
  preview: z.boolean().default(false),
});
export type RenderSettings = z.infer<typeof renderSettingsSchema>;

/** Duration of a timeline = end of the last clip on any track. */
export function timelineDurationMs(t: Timeline): number {
  let end = 0;
  for (const track of t.tracks) {
    for (const c of track.clips) {
      const clipEnd =
        c.type === "video"
          ? c.startMs + Math.round((c.outMs - c.inMs) / c.speed)
          : c.type === "image"
            ? c.startMs + c.durationMs
            : c.type === "audio"
              ? c.startMs + (c.outMs - c.inMs)
              : c.endMs;
      if (clipEnd > end) end = clipEnd;
    }
  }
  return end;
}
