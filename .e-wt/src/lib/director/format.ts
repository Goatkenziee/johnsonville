/**
 * Storytelling formats ("make videos like this"). A FormatSpec is the reusable recipe the
 * Director follows episode after episode: structure, narration, pacing, look, editing, music,
 * hooks and series rules. It is both
 *  - the structured-output contract Claude fills in when it analyses a reference video, and
 *  - the JSON stored in formats.spec and injected into the planner prompts.
 * Isomorphic (no server imports): the UI renders and edits the same shape.
 */
import { z } from "zod";
import { ASPECT_RATIOS } from "@/lib/types/generation";
import { SHOT_SIZES, SHOT_TRANSITIONS } from "@/lib/director/schema";

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

export const beatSchema = z.object({
  name: z.string().describe("short beat name, e.g. 'Cold open', 'Inciting incident', 'Twist'"),
  purpose: z.string().describe("what this beat does for the audience"),
  startPct: z.number().describe("0-100: where the beat starts, as a percentage of the episode runtime"),
  endPct: z.number().describe("0-100: where the beat ends"),
  notes: z.string().optional().describe("how the beat is executed on screen / in narration"),
});
export type FormatBeat = z.infer<typeof beatSchema>;

export const formatSpecSchema = z.object({
  name: z.string().describe("name of the format, e.g. 'Midnight Confession'"),
  loglinePattern: z
    .string()
    .describe("fill-in-the-blanks logline every episode follows, e.g. 'A [ordinary person] discovers [secret] and must [choice] before [deadline].'"),
  genre: z.string(),
  length: z.object({
    minSec: z.number().describe("shortest typical episode in seconds"),
    maxSec: z.number().describe("longest typical episode in seconds"),
    typicalSec: z.number().describe("the usual episode length in seconds"),
  }),
  aspectRatio: z.enum(ASPECT_RATIOS).describe("native framing of the format (9:16 for shorts, 16:9 for long form)"),
  structure: z.object({
    beats: z.array(beatSchema).describe("3-9 beats that cover 0-100% of the runtime in order"),
  }),
  narration: z.object({
    enabled: z.boolean().describe("true when a voice-over narrator carries the story"),
    voice: z.string().describe("voice casting description: timbre, age, accent, energy"),
    pov: z.enum(["first", "second", "third", "none"]).describe("narrative point of view"),
    tone: z.string(),
    wpm: z.number().describe("words per minute of the narration (130 calm, 160 brisk, 190 fast)"),
  }),
  dialogue: z.object({
    style: z.string().describe("how on-screen characters speak, or 'none'"),
    density: z.enum(["none", "sparse", "moderate", "heavy"]),
  }),
  visual: z.object({
    look: z.string().describe("one-paragraph look: medium, era, grade, texture"),
    lighting: z.string(),
    palette: z.array(z.string()).describe("4-7 named colors"),
    cameraLanguage: z.string().describe("lenses, movement habits, framing rules"),
    shotLengthAvgSec: z.number().describe("average shot length in seconds"),
    shotLengthVarianceSec: z.number().describe("typical deviation of shot length in seconds"),
    shotTypes: z
      .array(z.object({ size: z.enum(SHOT_SIZES), pct: z.number().describe("share of shots, 0-100") }))
      .describe("mix of shot sizes; pct sums to about 100"),
  }),
  editing: z.object({
    cutRhythm: z.string().describe("how cuts relate to narration / music / action"),
    transitions: z.array(z.enum(SHOT_TRANSITIONS)).describe("transitions the format uses, most common first"),
    captions: z.object({
      enabled: z.boolean().describe("burned-in captions / karaoke subtitles"),
      position: z.enum(["top", "middle", "bottom"]),
      style: z.string().describe("e.g. 'bold white word-by-word with black outline'"),
    }),
    bRoll: z.string().describe("how cutaways / inserts / b-roll are used"),
  }),
  music: z.object({
    style: z.string(),
    intensity: z.enum(["low", "medium", "high"]),
    curve: z
      .array(z.object({ atPct: z.number().describe("0-100 runtime position"), level: z.number().describe("0-1 intensity") }))
      .describe("intensity of the score over the runtime"),
  }),
  hooks: z.object({
    coldOpen: z.string().describe("how the first 3 seconds grab the viewer"),
    endHook: z.string().describe("how every episode ends to pull viewers into the next"),
  }),
  cadence: z.object({
    episodeCadence: z.string().describe("e.g. 'daily 60 s episodes, one self-contained story each'"),
    seriesRules: z.array(z.string()).describe("rules that keep episodes recognisably the same show"),
    recurringElements: z.array(z.string()).describe("catchphrases, title cards, recurring locations / motifs"),
  }),
  doList: z.array(z.string()).describe("things every episode must do"),
  dontList: z.array(z.string()).describe("things the format never does"),
});
export type FormatSpec = z.infer<typeof formatSpecSchema>;

/** What we know about the reference (URL metadata, uploaded clip analysis, user notes). */
export interface FormatSourceMeta {
  title?: string;
  channel?: string;
  description?: string;
  tags?: string[];
  thumbnailUrl?: string;
  durationSec?: number;
  /** Free text from the user ("keep the twist ending, but in space"). */
  notes?: string;
  /** Speech-to-text of the reference, when it was analysed. */
  transcript?: string;
  /** Measured from an uploaded / downloaded clip. */
  stats?: { sceneCuts?: number; avgShotSec?: number; speechWords?: number; wpm?: number };
  /** How the spec was produced. */
  analyzer?: "claude" | "heuristic" | "library";
  warnings?: string[];
}

export const FORMAT_PLATFORMS = ["youtube", "tiktok", "upload", "other"] as const;
export type FormatPlatform = (typeof FORMAT_PLATFORMS)[number];

/** PATCH /formats/:id: every top-level spec section can be replaced, name/description edited. */
export const updateFormatSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).nullable().optional(),
  isPublic: z.boolean().optional(),
  spec: formatSpecSchema.partial().optional(),
});
export type UpdateFormatInput = z.infer<typeof updateFormatSchema>;

export const createFormatSchema = z
  .object({
    url: z.url().max(2000).optional(),
    assetId: z.string().min(1).max(100).optional(),
    notes: z.string().max(4000).optional(),
    name: z.string().min(1).max(120).optional(),
    /** Start from one of FORMAT_LIBRARY instead of analysing a reference. */
    libraryId: z.string().max(80).optional(),
  })
  .refine((v) => v.url || v.assetId || v.notes || v.libraryId, { message: "Provide a url, an uploaded video, notes or a library format" });
export type CreateFormatInput = z.infer<typeof createFormatSchema>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));

/** Make a (Claude- or user-produced) spec safe to use: sorted beats in 0-100, sane numbers. */
export function normalizeFormatSpec(spec: FormatSpec): FormatSpec {
  const typical = clamp(spec.length.typicalSec, 5, 3600);
  const minSec = clamp(Math.min(spec.length.minSec, typical), 5, 3600);
  const maxSec = clamp(Math.max(spec.length.maxSec, typical), minSec, 3600);
  const beats = [...spec.structure.beats]
    .map((b) => ({ ...b, startPct: clamp(b.startPct, 0, 100), endPct: clamp(b.endPct, 0, 100) }))
    .map((b) => ({ ...b, endPct: Math.max(b.startPct, b.endPct) }))
    .sort((a, b) => a.startPct - b.startPct);
  const avg = clamp(spec.visual.shotLengthAvgSec, 0.8, 20);
  return {
    ...spec,
    length: { minSec, maxSec, typicalSec: typical },
    structure: { beats },
    narration: { ...spec.narration, wpm: clamp(spec.narration.wpm, 90, 240) },
    visual: { ...spec.visual, shotLengthAvgSec: avg, shotLengthVarianceSec: clamp(spec.visual.shotLengthVarianceSec, 0, avg) },
    music: { ...spec.music, curve: spec.music.curve.map((c) => ({ atPct: clamp(c.atPct, 0, 100), level: clamp(c.level, 0, 1) })).sort((a, b) => a.atPct - b.atPct) },
  };
}

/** Episode length to use when the user did not pick one: the format's typical runtime. */
export function formatTargetSeconds(spec: FormatSpec): number {
  return Math.round(clamp(spec.length.typicalSec, 10, 1800));
}

/**
 * Split `totalSec` into shot durations that follow the format's pacing: mean
 * `shotLengthAvgSec`, alternating +/- `shotLengthVarianceSec` (deterministic so mock runs are
 * reproducible), each clamped to what video models can render (1.5-12 s).
 */
export function formatShotDurations(spec: FormatSpec, totalSec: number): number[] {
  const avg = clamp(spec.visual.shotLengthAvgSec, 1.5, 12);
  const variance = clamp(spec.visual.shotLengthVarianceSec, 0, avg - 1);
  const n = Math.max(1, Math.round(totalSec / avg));
  const pattern = [0, 1, -1, 0.5, -0.5];
  const raw = Array.from({ length: n }, (_, i) => clamp(avg + pattern[i % pattern.length]! * variance, 1.5, 12));
  const k = totalSec / raw.reduce((a, b) => a + b, 0);
  const out = raw.map((d) => clamp(Math.round(d * k * 2) / 2, 1.5, 12));
  const diff = totalSec - out.reduce((a, b) => a + b, 0);
  out[n - 1] = clamp(Math.round((out[n - 1]! + diff) * 2) / 2, 1.5, 12);
  return out;
}

/** The beat active at `pct` (0-100) of the runtime. */
export function beatAt(spec: FormatSpec, pct: number): FormatBeat | null {
  const beats = spec.structure.beats;
  return beats.find((b) => pct >= b.startPct && pct < b.endPct) ?? beats.at(pct >= 100 ? -1 : 0) ?? null;
}

/** Music intensity (0-1) at `pct` of the runtime, linearly interpolated along the curve. */
export function musicLevelAt(spec: FormatSpec, pct: number): number {
  const c = spec.music.curve;
  if (!c.length) return spec.music.intensity === "high" ? 0.8 : spec.music.intensity === "medium" ? 0.5 : 0.25;
  if (pct <= c[0]!.atPct) return c[0]!.level;
  for (let i = 1; i < c.length; i++) {
    const a = c[i - 1]!;
    const b = c[i]!;
    if (pct <= b.atPct) return b.atPct === a.atPct ? b.level : a.level + ((b.level - a.level) * (pct - a.atPct)) / (b.atPct - a.atPct);
  }
  return c.at(-1)!.level;
}

/** Plain-text brief of the format for planner prompts (showrunner + screenwriter). */
export function describeFormatSpec(spec: FormatSpec, opts: { targetSec?: number; episodeIndex?: number } = {}): string {
  const target = opts.targetSec ?? spec.length.typicalSec;
  const lines: Array<string | null> = [
    `FORMAT "${spec.name}" (${spec.genre}) — follow it faithfully; the audience subscribes for exactly this recipe.`,
    `Logline pattern: ${spec.loglinePattern}`,
    `Runtime: typically ${spec.length.typicalSec}s (range ${spec.length.minSec}-${spec.length.maxSec}s); this episode ~${target}s. Native aspect ${spec.aspectRatio}.`,
    `Structure (percent of runtime):\n${spec.structure.beats
      .map((b) => `- ${Math.round(b.startPct)}-${Math.round(b.endPct)}% (~${Math.round((b.startPct / 100) * target)}-${Math.round((b.endPct / 100) * target)}s) ${b.name}: ${b.purpose}${b.notes ? ` (${b.notes})` : ""}`)
      .join("\n")}`,
    spec.narration.enabled
      ? `Narration: ON. A narrator character (key "narrator") speaks in ${spec.narration.pov} person, ${spec.narration.tone}, voice: ${spec.narration.voice}, about ${spec.narration.wpm} words per minute (≈${(spec.narration.wpm / 60).toFixed(1)} words/s). Narration carries the story; put it in shot dialogue lines with characterKey "narrator" and keep each line within its shot duration.`
      : "Narration: OFF. The story is told by picture, sound and character dialogue.",
    `Dialogue: ${spec.dialogue.density === "none" ? "none" : `${spec.dialogue.density} — ${spec.dialogue.style}`}.`,
    `Visual: ${spec.visual.look}. Lighting: ${spec.visual.lighting}. Palette: ${spec.visual.palette.join(", ")}. Camera: ${spec.visual.cameraLanguage}.`,
    `Pacing: average shot ${spec.visual.shotLengthAvgSec}s (±${spec.visual.shotLengthVarianceSec}s) → about ${Math.max(1, Math.round(target / spec.visual.shotLengthAvgSec))} shots. Shot mix: ${spec.visual.shotTypes.map((s) => `${s.size.replace(/_/g, " ")} ${Math.round(s.pct)}%`).join(", ")}.`,
    `Editing: ${spec.editing.cutRhythm}. Transitions: ${spec.editing.transitions.join(", ") || "cut"}. B-roll: ${spec.editing.bRoll}. Captions: ${spec.editing.captions.enabled ? `ON (${spec.editing.captions.position}, ${spec.editing.captions.style})` : "off"}.`,
    `Music: ${spec.music.style}, ${spec.music.intensity} intensity${spec.music.curve.length ? `; curve ${spec.music.curve.map((c) => `${Math.round(c.atPct)}%→${c.level.toFixed(1)}`).join(" ")}` : ""}.`,
    `Hook: ${spec.hooks.coldOpen}. End hook: ${spec.hooks.endHook}.`,
    `Cadence: ${spec.cadence.episodeCadence}.${opts.episodeIndex !== undefined ? ` This is episode ${opts.episodeIndex + 1}: a fresh story in the same recipe, same show identity.` : ""}`,
    spec.cadence.seriesRules.length ? `Series rules:\n${spec.cadence.seriesRules.map((r) => `- ${r}`).join("\n")}` : null,
    spec.cadence.recurringElements.length ? `Recurring elements (repeat every episode):\n${spec.cadence.recurringElements.map((r) => `- ${r}`).join("\n")}` : null,
    spec.doList.length ? `ALWAYS:\n${spec.doList.map((r) => `- ${r}`).join("\n")}` : null,
    spec.dontList.length ? `NEVER:\n${spec.dontList.map((r) => `- ${r}`).join("\n")}` : null,
  ];
  return lines.filter((l): l is string => Boolean(l)).join("\n");
}

// ---------------------------------------------------------------------------
// Built-in starter formats
// ---------------------------------------------------------------------------

type DeepPartial<T> = { [K in keyof T]?: T[K] extends Array<infer U> ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K] };

function merge<T extends object>(base: T, patch: DeepPartial<T>): T {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    const cur = out[k];
    out[k] = v && typeof v === "object" && !Array.isArray(v) && cur && typeof cur === "object" && !Array.isArray(cur) ? merge(cur as object, v as object) : v;
  }
  return out as T;
}

export const DEFAULT_FORMAT_SPEC: FormatSpec = {
  name: "Starter format",
  loglinePattern: "A [protagonist] wants [goal] but [obstacle] stands in the way; they [choice] and [outcome].",
  genre: "drama",
  length: { minSec: 45, maxSec: 90, typicalSec: 60 },
  aspectRatio: "16:9",
  structure: {
    beats: [
      { name: "Hook", purpose: "Stop the scroll with a question or striking image", startPct: 0, endPct: 10 },
      { name: "Setup", purpose: "Who, where, what they want", startPct: 10, endPct: 30 },
      { name: "Escalation", purpose: "Obstacles stack up", startPct: 30, endPct: 70 },
      { name: "Turn", purpose: "The reveal or decision that changes everything", startPct: 70, endPct: 90 },
      { name: "Payoff + hook", purpose: "Land the emotion and open the next episode", startPct: 90, endPct: 100 },
    ],
  },
  narration: { enabled: false, voice: "warm, clear, mid-pace", pov: "none", tone: "intimate", wpm: 150 },
  dialogue: { style: "short, spoken-sounding lines", density: "sparse" },
  visual: {
    look: "Cinematic live-action, natural skin tones, shallow depth of field, gentle grain",
    lighting: "motivated practical light, soft key",
    palette: ["teal shadow", "amber highlight", "deep navy", "warm skin"],
    cameraLanguage: "35mm and 50mm primes, slow dolly moves, eye-level framing",
    shotLengthAvgSec: 5,
    shotLengthVarianceSec: 1.5,
    shotTypes: [
      { size: "wide", pct: 20 },
      { size: "medium", pct: 40 },
      { size: "close", pct: 30 },
      { size: "insert", pct: 10 },
    ],
  },
  editing: {
    cutRhythm: "cut on action and on dialogue beats",
    transitions: ["cut", "dissolve"],
    captions: { enabled: false, position: "bottom", style: "clean white sans-serif with soft shadow" },
    bRoll: "inserts of props and environment between character shots",
  },
  music: {
    style: "modern cinematic underscore",
    intensity: "medium",
    curve: [
      { atPct: 0, level: 0.3 },
      { atPct: 70, level: 0.7 },
      { atPct: 90, level: 0.9 },
      { atPct: 100, level: 0.3 },
    ],
  },
  hooks: { coldOpen: "Open mid-moment on the most intriguing image, no title card", endHook: "End on an unanswered question that the next episode picks up" },
  cadence: {
    episodeCadence: "one self-contained episode per release with a thread that carries across",
    seriesRules: ["Same cast, same look, same music motif every episode", "Each episode stands alone but advances the larger arc"],
    recurringElements: ["opening image", "title card"],
  },
  doList: ["Hook in the first 3 seconds", "One clear emotional turn", "End with a reason to watch the next one"],
  dontList: ["Exposition dumps", "Unmotivated camera moves", "Text or logos in generated frames"],
};

export interface LibraryFormat {
  slug: string;
  name: string;
  description: string;
  spec: FormatSpec;
}

function lib(slug: string, name: string, description: string, patch: DeepPartial<FormatSpec>): LibraryFormat {
  return { slug, name, description, spec: normalizeFormatSpec(merge(DEFAULT_FORMAT_SPEC, { ...patch, name })) };
}

const curve = (...pts: Array<[number, number]>) => pts.map(([atPct, level]) => ({ atPct, level }));

export const FORMAT_LIBRARY: LibraryFormat[] = [
  lib("lantern-tales", "Lantern Tales", "A cinematic short story told by a calm narrator over painterly live-action scenes, ending on a quiet twist.", {
    genre: "narrated short story",
    loglinePattern: "On [night/season], [an ordinary person] finds [strange object] and learns [bittersweet truth].",
    length: { minSec: 60, maxSec: 120, typicalSec: 90 },
    narration: { enabled: true, voice: "warm, unhurried storyteller, 50s, soft gravel, slight storybook cadence", pov: "third", tone: "tender, wry, reflective", wpm: 140 },
    dialogue: { style: "rare, whispered fragments inside narration", density: "sparse" },
    visual: { look: "Cinematic live-action, golden-hour grade, soft halation, 35mm film grain, storybook framing", lighting: "lantern and window light, warm pools in dark rooms", palette: ["lantern amber", "ink blue", "moss green", "parchment", "dusk rose"], cameraLanguage: "slow push-ins, locked wides, gentle parallax; never handheld", shotLengthAvgSec: 6, shotLengthVarianceSec: 1.5, shotTypes: [{ size: "wide", pct: 30 }, { size: "medium", pct: 30 }, { size: "close", pct: 20 }, { size: "insert", pct: 20 }] },
    editing: { cutRhythm: "cut on the end of each narrated sentence; hold one beat of silence before the twist", transitions: ["dissolve", "cut", "fade_to_black"], captions: { enabled: false, position: "bottom", style: "none" }, bRoll: "tactile inserts: hands, objects, weather, windows" },
    music: { style: "felt piano and warm strings", intensity: "low", curve: curve([0, 0.2], [60, 0.45], [85, 0.7], [100, 0.2]) },
    structure: { beats: [{ name: "Cold open", purpose: "A single intriguing image plus one line of narration", startPct: 0, endPct: 8 }, { name: "Ordinary world", purpose: "Place and person, the small ache", startPct: 8, endPct: 28 }, { name: "The find", purpose: "Object or event disrupts the evening", startPct: 28, endPct: 50 }, { name: "Following it", purpose: "Investigation with rising wonder", startPct: 50, endPct: 78 }, { name: "Quiet twist", purpose: "The truth recontextualises the opening", startPct: 78, endPct: 94 }, { name: "Closing line", purpose: "One last narrated line and a lingering image", startPct: 94, endPct: 100 }] },
    hooks: { coldOpen: "A striking still image and the narrator's first line, a promise: 'This is the night the lamps went out in Harrow Lane.'", endHook: "A final line that reframes the story and teases a new place for tomorrow's tale" },
    cadence: { episodeCadence: "a complete tale every episode, loosely connected through the lantern-keeper narrator", seriesRules: ["Narrator never appears on screen", "Every tale features light (lantern, candle, screen) as a motif", "Twist is emotional, not shocking"], recurringElements: ["opening line starting 'This is the night'", "a lantern lit in the last shot"] },
    doList: ["Narration drives every scene", "Hold on faces during the twist", "End with the lit lantern"],
    dontList: ["On-screen text", "Fast cutting", "Cynical punchlines"],
  }),
  lib("cel-saga", "Cel Saga", "A weekly anime-style episode: bold cold open, escalating action, emotional beat, cliffhanger.", {
    genre: "anime adventure",
    loglinePattern: "[Hero] with [power] must stop [threat] before [deadline], but [rival] has [personal stake].",
    length: { minSec: 90, maxSec: 180, typicalSec: 120 },
    narration: { enabled: false, voice: "n/a", pov: "none", tone: "dramatic", wpm: 150 },
    dialogue: { style: "expressive, emotional exclamations, short battle calls, quiet confessions", density: "moderate" },
    visual: { look: "Hand-drawn anime film look, clean cel shading, painterly skies, bold ink outlines, speed lines on action", lighting: "dramatic rim light, sunset skies, glowing energy effects", palette: ["sakura pink", "electric cyan", "dusk violet", "warm cream", "deep indigo"], cameraLanguage: "dynamic low angles, fast whip pans, dramatic push-ins on emotion, held wides for scale", shotLengthAvgSec: 3.5, shotLengthVarianceSec: 1.5, shotTypes: [{ size: "wide", pct: 20 }, { size: "medium", pct: 25 }, { size: "close", pct: 35 }, { size: "extreme_close", pct: 10 }, { size: "insert", pct: 10 }] },
    editing: { cutRhythm: "fast cuts in action, long held reaction shots in emotion", transitions: ["cut", "whip", "smash_cut"], captions: { enabled: true, position: "bottom", style: "clean white subtitles with thin black outline" }, bRoll: "sky, city and nature cutaways for scene changes" },
    music: { style: "orchestral rock with soaring strings and driving drums", intensity: "high", curve: curve([0, 0.6], [30, 0.5], [70, 0.9], [90, 1], [100, 0.4]) },
    structure: { beats: [{ name: "Cold open", purpose: "Mid-action teaser or striking dream", startPct: 0, endPct: 12 }, { name: "Opening title beat", purpose: "Title card sting", startPct: 12, endPct: 16 }, { name: "Setup", purpose: "Slice of life and the new problem", startPct: 16, endPct: 38 }, { name: "Confrontation", purpose: "Fight or chase", startPct: 38, endPct: 72 }, { name: "Emotional beat", purpose: "A choice shows who the hero is", startPct: 72, endPct: 90 }, { name: "Cliffhanger", purpose: "Reveal and 'To be continued'", startPct: 90, endPct: 100 }] },
    hooks: { coldOpen: "Mid-battle freeze frame: 'Three hours earlier...'", endHook: "A new character or betrayal appears in the final shot" },
    cadence: { episodeCadence: "weekly 2-minute episodes, 12-episode arcs", seriesRules: ["Power rules stay consistent", "Every episode advances rival or mystery thread", "Hero loses something small in every episode"], recurringElements: ["title sting at 12%", "end-card 'To be continued'"] },
    doList: ["Strong silhouettes and readable action", "Hold a beat of silence before the cliffhanger"],
    dontList: ["Photoreal faces", "Gore", "Long exposition scenes"],
  }),
  lib("plain-sight-explainer", "Plain Sight Explainer", "A documentary-style explainer: one big question, three surprising answers, one clear takeaway.", {
    genre: "documentary explainer",
    loglinePattern: "Why does [familiar thing] actually [surprising behaviour]? Three reasons, and the last one changes how you see it.",
    length: { minSec: 60, maxSec: 180, typicalSec: 120 },
    aspectRatio: "16:9",
    narration: { enabled: true, voice: "clear, confident presenter, 30s, neutral accent, friendly authority", pov: "second", tone: "curious, precise, lightly humorous", wpm: 165 },
    dialogue: { style: "none; narration only", density: "none" },
    visual: { look: "Clean photoreal documentary imagery with motion graphics-style infographics rendered as scenes, high clarity, neutral grade", lighting: "even daylight and soft studio light", palette: ["slate", "signal orange", "paper white", "teal", "charcoal"], cameraLanguage: "slow pans and tracking shots over subjects, macro inserts, aerial establishing shots", shotLengthAvgSec: 4, shotLengthVarianceSec: 1, shotTypes: [{ size: "wide", pct: 25 }, { size: "aerial", pct: 10 }, { size: "medium", pct: 25 }, { size: "insert", pct: 30 }, { size: "close", pct: 10 }] },
    editing: { cutRhythm: "one visual idea per narrated sentence; cuts land on key words", transitions: ["cut", "dissolve", "wipe"], captions: { enabled: true, position: "bottom", style: "bold white key-phrase captions with soft shadow" }, bRoll: "constant: every claim is illustrated by a concrete image" },
    music: { style: "light electronic pulse with plucked synths", intensity: "low", curve: curve([0, 0.4], [50, 0.4], [90, 0.55], [100, 0.3]) },
    structure: { beats: [{ name: "The question", purpose: "Pose the puzzle with a startling image", startPct: 0, endPct: 10 }, { name: "Reason one", purpose: "The obvious answer", startPct: 10, endPct: 35 }, { name: "Reason two", purpose: "The deeper cause", startPct: 35, endPct: 62 }, { name: "Reason three", purpose: "The surprising twist", startPct: 62, endPct: 88 }, { name: "Takeaway", purpose: "One sentence to remember and a question for next time", startPct: 88, endPct: 100 }] },
    hooks: { coldOpen: "Ask the question over the most arresting image of the subject", endHook: "Tease the next question: 'But that leaves one puzzle...'" },
    cadence: { episodeCadence: "twice a week, one question per episode", seriesRules: ["Always three reasons", "No claim without an illustrating shot", "Plain words, no jargon"], recurringElements: ["opening question", "closing 'Now you know'"] },
    doList: ["Concrete numbers and comparisons", "Pause before the twist"],
    dontList: ["Clickbait promises the video does not pay off", "Real people's faces or logos"],
  }),
  lib("midnight-confession", "Midnight Confession", "First-person horror narration: a slow dread build over eerie imagery, a final-second scare.", {
    genre: "horror narration",
    loglinePattern: "I never told anyone what happened at [place] on [date]. Now [sign it is happening again].",
    length: { minSec: 60, maxSec: 150, typicalSec: 90 },
    aspectRatio: "9:16",
    narration: { enabled: true, voice: "low, hushed, intimate male or female voice, 30s, breath audible, deliberate pauses", pov: "first", tone: "dread, confessional, understated", wpm: 130 },
    dialogue: { style: "almost none; a single whispered line in the climax", density: "sparse" },
    visual: { look: "Desaturated found-footage horror, grainy night imagery, sodium-vapour streetlights, deep shadows with just visible shapes", lighting: "single practical sources, flashlight beams, moonlight through blinds", palette: ["sickly green", "bruise purple", "near-black", "sodium amber", "bone white"], cameraLanguage: "slow creeping push-ins, handheld drift, static wides with something small wrong in frame", shotLengthAvgSec: 5, shotLengthVarianceSec: 2, shotTypes: [{ size: "wide", pct: 30 }, { size: "medium", pct: 20 }, { size: "close", pct: 15 }, { size: "pov", pct: 20 }, { size: "insert", pct: 15 }] },
    editing: { cutRhythm: "lingering holds that get shorter as dread rises; silence before the scare, smash cut on the scare", transitions: ["cut", "fade_to_black", "smash_cut"], captions: { enabled: true, position: "middle", style: "bold white word-by-word captions with black outline" }, bRoll: "empty rooms, doorways, reflections, nature at night" },
    music: { style: "sub-bass drones, detuned piano, distant metallic scrapes", intensity: "medium", curve: curve([0, 0.15], [50, 0.35], [85, 0.8], [92, 0], [95, 1], [100, 0.1]) },
    structure: { beats: [{ name: "Hook line", purpose: "A chilling first sentence over a wrong-feeling image", startPct: 0, endPct: 8 }, { name: "Normal", purpose: "Ground the place and the narrator", startPct: 8, endPct: 25 }, { name: "First sign", purpose: "Something small is off", startPct: 25, endPct: 50 }, { name: "Escalation", purpose: "Signs pile up, narrator denies them", startPct: 50, endPct: 82 }, { name: "Silence", purpose: "Cut the music before the reveal", startPct: 82, endPct: 90 }, { name: "Sting", purpose: "Final-second scare and a lingering implication", startPct: 90, endPct: 100 }] },
    hooks: { coldOpen: "A whispered first line: 'Don't open the door if you hear me knocking.'", endHook: "The narrator reveals they are not alone / the story is still happening" },
    cadence: { episodeCadence: "daily, each a new confession; recurring narrator", seriesRules: ["Never show the monster clearly", "No gore", "Narrator survives or doesn't, never explained"], recurringElements: ["opening whisper", "a single clock tick before the scare"] },
    doList: ["Use silence", "Leave one question unanswered"],
    dontList: ["Jump scares before 85% of the runtime", "Gore", "Real locations or people"],
  }),
  lib("signal-lost", "Signal Lost", "A sci-fi micro-series: one crew, one anomaly, one cliffhanger per episode.", {
    genre: "sci-fi micro-series",
    loglinePattern: "The crew of [ship/station] receive [anomaly] and discover [impossible fact], but [cost].",
    length: { minSec: 60, maxSec: 120, typicalSec: 90 },
    aspectRatio: "16:9",
    narration: { enabled: false, voice: "n/a", pov: "none", tone: "tense", wpm: 150 },
    dialogue: { style: "terse, technical, overlapping comms chatter with human cracks", density: "moderate" },
    visual: { look: "Hard sci-fi realism, anamorphic widescreen, cold steel interiors, holographic UI glows, lens flares", lighting: "cool key from consoles, hard rim lights, red alert strobes", palette: ["steel blue", "alert red", "console cyan", "warm skin", "void black"], cameraLanguage: "slow tracking through corridors, wide anamorphic establishing shots, tight handheld during alarms", shotLengthAvgSec: 4.5, shotLengthVarianceSec: 1.5, shotTypes: [{ size: "extreme_wide", pct: 10 }, { size: "wide", pct: 20 }, { size: "medium", pct: 30 }, { size: "close", pct: 25 }, { size: "over_shoulder", pct: 15 }] },
    editing: { cutRhythm: "match cuts between console data and faces; tempo rises with the alarm", transitions: ["cut", "match_cut", "smash_cut", "fade_to_black"], captions: { enabled: true, position: "bottom", style: "clean white cinematic subtitles" }, bRoll: "planet and ship exterior beauty shots, UI inserts" },
    music: { style: "analog synth pulses with low strings", intensity: "medium", curve: curve([0, 0.3], [40, 0.5], [80, 0.85], [100, 0.5]) },
    structure: { beats: [{ name: "Teaser", purpose: "The anomaly hits in the first seconds", startPct: 0, endPct: 10 }, { name: "Crew in motion", purpose: "Routine broken, roles shown", startPct: 10, endPct: 30 }, { name: "Investigation", purpose: "Evidence builds, two crew disagree", startPct: 30, endPct: 65 }, { name: "Crisis", purpose: "The cost of knowing", startPct: 65, endPct: 88 }, { name: "Cliffhanger", purpose: "A new signal appears", startPct: 88, endPct: 100 }] },
    hooks: { coldOpen: "An alarm and a single impossible reading on a console", endHook: "A new signal or message that reframes the whole season" },
    cadence: { episodeCadence: "weekly 90-second episodes, 8-episode seasons", seriesRules: ["Technology stays consistent", "Someone pays a cost each episode", "Season mystery advances every episode"], recurringElements: ["ship log voice line at the end", "red alert strobe motif"] },
    doList: ["Use screens and light to tell exposition visually"],
    dontList: ["Lengthy technobabble", "Faster-than-light cheats without cost"],
  }),
  lib("one-more-step", "One More Step", "Motivational story: a real-feeling struggle, a low point, a turn driven by one small action.", {
    genre: "motivational story",
    loglinePattern: "[Person] almost gave up on [dream] until [small moment] showed them [truth].",
    length: { minSec: 45, maxSec: 90, typicalSec: 60 },
    aspectRatio: "9:16",
    narration: { enabled: true, voice: "grounded, earnest, mid-30s, rising warmth, slight rasp", pov: "second", tone: "encouraging, honest, never preachy", wpm: 155 },
    dialogue: { style: "one or two short quotes from a mentor figure", density: "sparse" },
    visual: { look: "Sun-soaked cinematic realism, slow-motion athletic and street imagery, high contrast grade, lens flares at the turn", lighting: "dawn and dusk sun, backlit silhouettes", palette: ["dawn gold", "asphalt grey", "sky blue", "sweat-glisten warm", "deep shadow"], cameraLanguage: "slow-motion tracking, low-angle hero shots, handheld at struggle, drone lift at the turn", shotLengthAvgSec: 3, shotLengthVarianceSec: 1, shotTypes: [{ size: "wide", pct: 20 }, { size: "medium", pct: 30 }, { size: "close", pct: 30 }, { size: "insert", pct: 20 }] },
    editing: { cutRhythm: "cut on narrated beats; accelerate through the montage; hold on the final image", transitions: ["cut", "dissolve", "whip"], captions: { enabled: true, position: "middle", style: "bold uppercase key words highlighted in gold" }, bRoll: "hands, feet, clocks, sunrise, small repeated actions" },
    music: { style: "build-up piano into uplifting orchestral drums", intensity: "high", curve: curve([0, 0.2], [45, 0.3], [65, 0.6], [85, 1], [100, 0.5]) },
    structure: { beats: [{ name: "Hook", purpose: "A blunt truth line over the low point", startPct: 0, endPct: 10 }, { name: "The struggle", purpose: "Relatable failure", startPct: 10, endPct: 40 }, { name: "Low point", purpose: "Silence, the urge to quit", startPct: 40, endPct: 58 }, { name: "The step", purpose: "A tiny action changes everything", startPct: 58, endPct: 80 }, { name: "Payoff", purpose: "Montage of progress and a closing line", startPct: 80, endPct: 100 }] },
    hooks: { coldOpen: "A blunt second-person statement: 'You are closer than you think.'", endHook: "A call to take one small step today" },
    cadence: { episodeCadence: "daily, new protagonist each time, same voice and structure", seriesRules: ["Real struggle, no magic fix", "Closing line is a single actionable sentence"], recurringElements: ["opening 'You'", "sunrise final shot"] },
    doList: ["Show effort physically"],
    dontList: ["Get-rich promises", "Medical claims", "Real people"],
  }),
  lib("lost-chapters", "Lost Chapters", "Historical mini-documentary: a forgotten event told with period-accurate reconstruction.", {
    genre: "historical mini-documentary",
    loglinePattern: "In [year], [people] at [place] faced [crisis]. What happened next is [why it still matters].",
    length: { minSec: 120, maxSec: 300, typicalSec: 180 },
    aspectRatio: "16:9",
    narration: { enabled: true, voice: "authoritative documentary narrator, 50s, British RP-adjacent, measured, gravitas", pov: "third", tone: "grave, vivid, respectful", wpm: 145 },
    dialogue: { style: "none; occasional read-aloud letters in the narrator voice", density: "none" },
    visual: { look: "Period reconstruction with archival texture: sepia-leaning grade, film scratches, engraved-map overlays rendered as scenes, painterly oils for the pre-photography era", lighting: "candle, lamp, overcast daylight", palette: ["sepia", "ink black", "faded red", "map green", "aged ivory"], cameraLanguage: "Ken Burns style slow push and drift over tableau, wide landscapes, close insets of letters and artefacts", shotLengthAvgSec: 6, shotLengthVarianceSec: 2, shotTypes: [{ size: "extreme_wide", pct: 15 }, { size: "wide", pct: 25 }, { size: "medium", pct: 20 }, { size: "insert", pct: 30 }, { size: "close", pct: 10 }] },
    editing: { cutRhythm: "long holds with slow dissolves; cut harder at moments of violence or turning points", transitions: ["dissolve", "cut", "fade_to_black"], captions: { enabled: false, position: "bottom", style: "place and date lower-third on first appearance only" }, bRoll: "maps, documents, artefacts, landscapes" },
    music: { style: "solemn strings and period instruments", intensity: "low", curve: curve([0, 0.3], [60, 0.4], [85, 0.7], [100, 0.25]) },
    structure: { beats: [{ name: "Date and place", purpose: "Locate the viewer in time", startPct: 0, endPct: 8 }, { name: "The world before", purpose: "What was at stake", startPct: 8, endPct: 30 }, { name: "The event", purpose: "Chronological narrative", startPct: 30, endPct: 70 }, { name: "Aftermath", purpose: "Consequences", startPct: 70, endPct: 90 }, { name: "Why it matters", purpose: "A line to the present", startPct: 90, endPct: 100 }] },
    hooks: { coldOpen: "The date, the place and a startling fact", endHook: "A reference to the next forgotten chapter" },
    cadence: { episodeCadence: "weekly, one forgotten event per episode", seriesRules: ["Every claim should be historically defensible", "No real-person likenesses of modern figures", "Respectful treatment of tragedy"], recurringElements: ["date opening line", "map as a recurring visual"] },
    doList: ["State uncertainty when sources disagree"],
    dontList: ["Invented quotes presented as fact", "Glorifying atrocities"],
  }),
  lib("moonbeam-bedtime", "Moonbeam Bedtime", "Kids bedtime story: gentle narrator, soft picture-book visuals, a sleepy ending.", {
    genre: "kids bedtime story",
    loglinePattern: "[Small animal] couldn't sleep, so [they] went looking for [thing], and found [cozy surprise].",
    length: { minSec: 90, maxSec: 240, typicalSec: 150 },
    aspectRatio: "16:9",
    narration: { enabled: true, voice: "soft, slow, motherly or fatherly storyteller, gentle smile in the voice", pov: "third", tone: "soothing, playful, safe", wpm: 115 },
    dialogue: { style: "tiny sweet exchanges between animal characters", density: "sparse" },
    visual: { look: "Watercolour picture-book animation, soft round shapes, gentle textures, glowing night skies", lighting: "moonlight, fireflies and lantern glow", palette: ["moon yellow", "twilight lavender", "mint", "peach", "cloud white"], cameraLanguage: "very slow drifts and gentle push-ins, always smooth, centred compositions", shotLengthAvgSec: 8, shotLengthVarianceSec: 2, shotTypes: [{ size: "wide", pct: 35 }, { size: "medium", pct: 35 }, { size: "close", pct: 20 }, { size: "insert", pct: 10 }] },
    editing: { cutRhythm: "slow, breathing; dissolves between scenes; nothing abrupt", transitions: ["dissolve", "fade_to_black", "cut"], captions: { enabled: true, position: "bottom", style: "large rounded storybook text" }, bRoll: "stars, moon, sleeping animals" },
    music: { style: "music-box lullaby with soft harp", intensity: "low", curve: curve([0, 0.3], [80, 0.2], [100, 0.1]) },
    structure: { beats: [{ name: "Goodnight opening", purpose: "A gentle invitation: 'Close your eyes...'", startPct: 0, endPct: 8 }, { name: "Can't sleep", purpose: "The cosy problem", startPct: 8, endPct: 25 }, { name: "Gentle journey", purpose: "Small kind encounters", startPct: 25, endPct: 75 }, { name: "Found it", purpose: "The warm surprise", startPct: 75, endPct: 90 }, { name: "Sleepy ending", purpose: "Everyone drifts to sleep, voice fades", startPct: 90, endPct: 100 }] },
    hooks: { coldOpen: "The narrator whispers a lullaby line over the moon", endHook: "'And tomorrow night, who knows where we'll go...'" },
    cadence: { episodeCadence: "nightly, same animal friends in new tiny adventures", seriesRules: ["Nothing scary, no conflict that is not resolved kindly", "Energy winds down through the episode", "Ends with characters asleep"], recurringElements: ["moon as a character", "closing goodnight to each friend"] },
    doList: ["Slow the pace towards the end"],
    dontList: ["Villains", "Loud music", "Fast cuts"],
  }),
  lib("beat-canvas", "Beat Canvas", "Music-video montage: visuals cut to the beat around a repeating chorus image.", {
    genre: "music video montage",
    loglinePattern: "A [performer or wanderer] moves through [worlds], each one a verse; the chorus is always [signature image].",
    length: { minSec: 60, maxSec: 180, typicalSec: 90 },
    aspectRatio: "9:16",
    narration: { enabled: false, voice: "n/a", pov: "none", tone: "none", wpm: 150 },
    dialogue: { style: "none", density: "none" },
    visual: { look: "Stylised high-fashion cinematic look, saturated colour blocking, neon and practical lights, lens flares, VHS grain accents", lighting: "neon, strobes, colour gels, backlit haze", palette: ["hot magenta", "electric blue", "acid yellow", "jet black", "chrome"], cameraLanguage: "whip pans, orbit shots, speed ramps, rack focus, symmetrical hero framings", shotLengthAvgSec: 2, shotLengthVarianceSec: 0.7, shotTypes: [{ size: "wide", pct: 20 }, { size: "medium", pct: 25 }, { size: "close", pct: 25 }, { size: "extreme_close", pct: 15 }, { size: "insert", pct: 15 }] },
    editing: { cutRhythm: "cuts land on every downbeat; faster on chorus", transitions: ["cut", "whip", "smash_cut", "match_cut"], captions: { enabled: false, position: "bottom", style: "lyric text only when requested" }, bRoll: "texture and abstract light inserts between performance shots" },
    music: { style: "driving electronic pop, four-on-the-floor", intensity: "high", curve: curve([0, 0.5], [25, 0.7], [30, 1], [55, 0.7], [60, 1], [100, 0.8]) },
    structure: { beats: [{ name: "Intro", purpose: "Teaser of the chorus image", startPct: 0, endPct: 10 }, { name: "Verse", purpose: "World one, mid pace", startPct: 10, endPct: 30 }, { name: "Chorus", purpose: "Signature image, fastest cutting", startPct: 30, endPct: 50 }, { name: "Verse 2", purpose: "World two, escalate", startPct: 50, endPct: 70 }, { name: "Chorus + outro", purpose: "Return of the image, final freeze", startPct: 70, endPct: 100 }] },
    hooks: { coldOpen: "The chorus image at full strength for one second, then rewind", endHook: "Freeze on the signature image with a beat drop to silence" },
    cadence: { episodeCadence: "weekly track, each a new set of worlds", seriesRules: ["Chorus image repeats exactly each time", "Every verse changes world and colour palette"], recurringElements: ["chorus image", "colour-block palette per world"] },
    doList: ["Sync cut rhythm to the music tempo"],
    dontList: ["Dialogue", "Static shots longer than 3 seconds"],
  }),
  lib("audio-to-picture", "Audio-to-Picture", "Podcast-to-visuals: an audio conversation illustrated with calm b-roll, kinetic captions and character cutaways.", {
    genre: "podcast visualised",
    loglinePattern: "[Host] and [guest] discuss [topic]; every claim gets an image, every story a short reenactment.",
    length: { minSec: 90, maxSec: 300, typicalSec: 150 },
    aspectRatio: "9:16",
    narration: { enabled: true, voice: "two relaxed conversational voices, natural pacing, laughter allowed", pov: "first", tone: "casual, curious", wpm: 170 },
    dialogue: { style: "natural conversation, interruptions allowed; the audio is the spine", density: "heavy" },
    visual: { look: "Clean modern editorial imagery, soft studio grade, illustrated overlays and photoreal b-roll", lighting: "soft daylight and warm studio light", palette: ["warm white", "coral", "deep teal", "sand", "ink"], cameraLanguage: "gentle push-ins and parallax over b-roll, steady medium cutaways to the speakers", shotLengthAvgSec: 3.5, shotLengthVarianceSec: 1, shotTypes: [{ size: "medium", pct: 25 }, { size: "close", pct: 15 }, { size: "insert", pct: 40 }, { size: "wide", pct: 20 }] },
    editing: { cutRhythm: "a new image every sentence or two; cutaway to speakers on emphasis", transitions: ["cut", "dissolve"], captions: { enabled: true, position: "middle", style: "bold word-by-word captions, current word highlighted" }, bRoll: "constant; literal and metaphorical illustrations of each statement" },
    music: { style: "lo-fi beat under the dialogue", intensity: "low", curve: curve([0, 0.3], [50, 0.2], [100, 0.3]) },
    structure: { beats: [{ name: "Best quote", purpose: "The punchiest line of the episode first", startPct: 0, endPct: 8 }, { name: "Intro", purpose: "Who, topic", startPct: 8, endPct: 18 }, { name: "Stories", purpose: "Claims with illustrated reenactments", startPct: 18, endPct: 75 }, { name: "Insight", purpose: "The key takeaway", startPct: 75, endPct: 92 }, { name: "Outro", purpose: "Where to hear more, teaser", startPct: 92, endPct: 100 }] },
    hooks: { coldOpen: "Open on the most quotable sentence with captions", endHook: "Tease the next episode's guest or question" },
    cadence: { episodeCadence: "daily clips from a weekly show", seriesRules: ["Captions always on", "Never contradict the audio", "Consistent speaker looks across episodes"], recurringElements: ["quote card opening", "caption style"] },
    doList: ["Illustrate every concrete noun"],
    dontList: ["Real people's likeness unless the user supplied references", "Text-heavy slides"],
  }),
];

export function getLibraryFormat(slug: string): LibraryFormat | undefined {
  return FORMAT_LIBRARY.find((f) => f.slug === slug);
}

/** Bible character key of the (unseen) voice-over narrator in narrated formats. */
export const NARRATOR_KEY = "narrator";

/** Id prefix used for built-in formats in productions.formatId. */
export const BUILTIN_FORMAT_PREFIX = "builtin:";
