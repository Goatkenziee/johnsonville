/**
 * Visual styles: the *look and production pipeline* of a production, separate from the
 * storytelling format (src/lib/director/format.ts). A style decides how every frame is
 * prompted, whether shots are animated by a video model ("video") or are narrated stills
 * animated with Ken Burns moves in the edit ("stills" — how many top narrated story
 * channels are made, and far cheaper), whether captions are burned in, the cut rhythm and
 * the music direction. Generic names only: no real shows, studios or characters.
 *
 * Isomorphic (used by the director, the API and the UI).
 */
import type { AspectRatio } from "@/lib/types/generation";
import type { ProductionFormat, ProductionSettings, StoryBible } from "./schema";
import { DEFAULT_FORMAT_SPEC, NARRATOR_KEY, type FormatSpec } from "./format";

export type StylePipelineMode = "video" | "stills";
export type CutRhythm = "slow" | "medium" | "fast";

export interface StyleDef {
  id: string;
  name: string;
  description: string;
  category: "narrated" | "animation" | "live_action" | "social" | "music" | "kids";
  /** Prefixed to every keyframe / video prompt (the look-book line). */
  promptPrefix: string;
  /** Things every generation must avoid. */
  negative: string;
  pipeline: {
    mode: StylePipelineMode;
    captions: { enabled: boolean; style: string; position: "top" | "middle" | "bottom" };
    narration: { enabled: boolean; voice: string; tone: string; wpm: number };
    cutRhythm: CutRhythm;
    musicStyle: string;
  };
  recommendedModels: { image: string; video: string | null };
  /** Native framing (social styles are vertical). */
  aspectRatio?: AspectRatio;
  /** Closest production format for new productions in this style. */
  format: ProductionFormat;
  /** Topic used to render the style's preview sample. */
  sampleTopic: string;
  /** Words people use for this look in chat ("make it anime"). */
  keywords: string[];
}

const NO_CAPTIONS = { enabled: false, style: "", position: "bottom" as const };
const NO_NARRATION = { enabled: false, voice: "", tone: "", wpm: 150 };

export const STYLES: StyleDef[] = [
  {
    id: "narrated-stills",
    name: "Narrated story — slow-edit stills",
    description: "Painterly cinematic stills with slow pushes and dissolves, carried by a warm narrator. The look of the big narrated story channels, at a fraction of the cost of video.",
    category: "narrated",
    promptPrefix: "Cinematic digital painting, rich atmospheric lighting, painterly detail, film still composition",
    negative: "text, captions, watermark, logo, extra fingers, deformed faces, blurry",
    pipeline: {
      mode: "stills",
      captions: { enabled: true, style: "clean white serif with soft shadow", position: "bottom" },
      narration: { enabled: true, voice: "warm, deep storyteller voice, unhurried", tone: "intimate and suspenseful", wpm: 140 },
      cutRhythm: "slow",
      musicStyle: "slow ambient piano and strings",
    },
    recommendedModels: { image: "nano-banana-pro", video: null },
    format: "short_film",
    sampleTopic: "a lighthouse keeper who finds a letter from the future",
    keywords: ["narrated", "narration", "story channel", "slow edit", "slow-edit", "stills", "storytime", "story time"],
  },
  {
    id: "stick-figure-explainer",
    name: "Stick-figure explainer",
    description: "Hand-drawn stick figures on a clean white background, one idea per frame, brisk narration and bold captions.",
    category: "narrated",
    promptPrefix: "Simple hand-drawn stick figure illustration, thick black marker lines on a plain white background, minimal flat color accents, whiteboard explainer style",
    negative: "photorealistic, 3d render, shading, gradients, detailed faces, text, watermark",
    pipeline: {
      mode: "stills",
      captions: { enabled: true, style: "bold black word-by-word captions", position: "bottom" },
      narration: { enabled: true, voice: "friendly, curious, energetic explainer voice", tone: "playful and clear", wpm: 165 },
      cutRhythm: "medium",
      musicStyle: "light playful ukulele and pizzicato",
    },
    recommendedModels: { image: "nano-banana-2", video: null },
    format: "explainer",
    sampleTopic: "why the sky is blue, explained in sixty seconds",
    keywords: ["stick figure", "stick-figure", "stickman", "stick man", "whiteboard", "explainer"],
  },
  {
    id: "adult-animated-sitcom",
    name: "Adult animated sitcom",
    description: "Flat 2D TV-animation look with bold outlines, exaggerated expressions and punchy dialogue scenes.",
    category: "animation",
    promptPrefix: "2D adult animated sitcom style, flat colors, bold clean outlines, exaggerated cartoon expressions, TV animation background art",
    negative: "photorealistic, 3d render, anime, text, watermark, known cartoon characters",
    pipeline: {
      mode: "video",
      captions: NO_CAPTIONS,
      narration: NO_NARRATION,
      cutRhythm: "fast",
      musicStyle: "quirky upbeat sitcom stings",
    },
    recommendedModels: { image: "nano-banana-pro", video: "kling-4" },
    format: "animation",
    sampleTopic: "two roommates argue about a haunted toaster",
    keywords: ["sitcom", "adult animation", "adult animated", "cartoon"],
  },
  {
    id: "anime",
    name: "Anime",
    description: "Cel-shaded anime with expressive eyes, painted skies and dynamic camera moves.",
    category: "animation",
    promptPrefix: "High-quality anime, cel shading, expressive eyes, painted backgrounds, dramatic lighting, detailed key animation frame",
    negative: "photorealistic, 3d render, western cartoon, text, watermark, deformed hands",
    pipeline: { mode: "video", captions: NO_CAPTIONS, narration: NO_NARRATION, cutRhythm: "medium", musicStyle: "emotional orchestral anime score with piano" },
    recommendedModels: { image: "nano-banana-pro", video: "kling-4" },
    format: "anime",
    sampleTopic: "a young courier racing across rooftops at sunset",
    keywords: ["anime", "manga", "japanese animation"],
  },
  {
    id: "cinematic-live-action",
    name: "Cinematic live action",
    description: "Photoreal film look: anamorphic lenses, shallow depth of field, motivated light and a filmic grade.",
    category: "live_action",
    promptPrefix: "Cinematic live-action film still, anamorphic lens, shallow depth of field, motivated practical lighting, Kodak film grain, color graded",
    negative: "cartoon, illustration, text, watermark, plastic skin, deformed hands",
    pipeline: { mode: "video", captions: NO_CAPTIONS, narration: NO_NARRATION, cutRhythm: "medium", musicStyle: "modern cinematic underscore" },
    recommendedModels: { image: "nano-banana-pro", video: "veo-3.1" },
    format: "short_film",
    sampleTopic: "a detective walks into a rain-soaked diner at midnight",
    keywords: ["cinematic", "live action", "live-action", "realistic", "photoreal", "movie", "film look"],
  },
  {
    id: "documentary-archival",
    name: "Documentary / archival",
    description: "Archival photographs and documents brought to life with slow pans and an authoritative narrator.",
    category: "narrated",
    promptPrefix: "Authentic archival photograph, period-accurate detail, aged print texture, documentary photography",
    negative: "modern objects, text, watermark, cartoon, oversaturated",
    pipeline: {
      mode: "stills",
      captions: { enabled: false, style: "lower-third serif", position: "bottom" },
      narration: { enabled: true, voice: "measured, authoritative documentary narrator", tone: "informative and reflective", wpm: 145 },
      cutRhythm: "slow",
      musicStyle: "restrained documentary strings and soft piano",
    },
    recommendedModels: { image: "nano-banana-pro", video: null },
    format: "documentary",
    sampleTopic: "the forgotten engineers who built the first transatlantic cable",
    keywords: ["documentary", "archival", "history", "historical", "ken burns"],
  },
  {
    id: "true-crime-narration",
    name: "True-crime narration",
    description: "Moody evidence-board stills, case photos and slow pushes under a calm, unsettling narrator.",
    category: "narrated",
    promptPrefix: "Moody true-crime photograph, desaturated cold tones, evidence and case-file atmosphere, low-key lighting, film grain",
    negative: "gore, text, watermark, cartoon, bright cheerful colors",
    pipeline: {
      mode: "stills",
      captions: { enabled: true, style: "typewriter white with dark box", position: "bottom" },
      narration: { enabled: true, voice: "calm, low, slightly gravelly narrator", tone: "suspenseful and restrained", wpm: 145 },
      cutRhythm: "slow",
      musicStyle: "dark ambient drones and ticking percussion",
    },
    recommendedModels: { image: "nano-banana-pro", video: null },
    format: "documentary",
    sampleTopic: "the night the town's clock tower stopped and a banker vanished",
    keywords: ["true crime", "true-crime", "crime", "mystery", "case"],
  },
  {
    id: "horror-narration",
    name: "Horror narration",
    description: "Creepy, shadow-heavy stills with slow creeping zooms and a whispered narrator — the classic scary-story channel.",
    category: "narrated",
    promptPrefix: "Dark horror illustration, deep shadows, eerie fog, unsettling composition, muted desaturated palette, cinematic dread",
    negative: "gore, text, watermark, bright colors, cute",
    pipeline: {
      mode: "stills",
      captions: { enabled: true, style: "pale white serif, slight flicker", position: "bottom" },
      narration: { enabled: true, voice: "hushed, slow, unsettling narrator", tone: "creeping dread", wpm: 135 },
      cutRhythm: "slow",
      musicStyle: "horror drones, low strings and distant thumps",
    },
    recommendedModels: { image: "nano-banana-pro", video: null },
    format: "short_film",
    sampleTopic: "a night-shift guard hears footsteps on the floor that was sealed",
    keywords: ["horror", "scary", "creepy", "creepypasta", "spooky"],
  },
  {
    id: "claymation",
    name: "Claymation",
    description: "Handmade plasticine characters and miniature sets with stop-motion charm.",
    category: "animation",
    promptPrefix: "Stop-motion claymation, handmade plasticine characters with fingerprint texture, miniature sets, soft studio lighting, shallow depth of field",
    negative: "photorealistic humans, 2d, anime, text, watermark",
    pipeline: { mode: "video", captions: NO_CAPTIONS, narration: NO_NARRATION, cutRhythm: "medium", musicStyle: "whimsical woodwinds and glockenspiel" },
    recommendedModels: { image: "nano-banana-pro", video: "kling-4" },
    format: "animation",
    sampleTopic: "a clay inventor builds a robot out of teacups",
    keywords: ["claymation", "clay", "stop motion", "stop-motion", "plasticine"],
  },
  {
    id: "watercolor-storybook",
    name: "Watercolor storybook (kids)",
    description: "Soft watercolor picture-book pages read aloud by a gentle narrator. Made for bedtime stories.",
    category: "kids",
    promptPrefix: "Gentle watercolor children's picture-book illustration, soft washes, warm pastel palette, hand-painted paper texture, cozy and friendly",
    negative: "scary, violent, photorealistic, text, watermark, dark",
    pipeline: {
      mode: "stills",
      captions: { enabled: true, style: "rounded friendly storybook font", position: "bottom" },
      narration: { enabled: true, voice: "gentle, warm bedtime-story voice", tone: "cozy and kind", wpm: 130 },
      cutRhythm: "slow",
      musicStyle: "soft lullaby with music box and harp",
    },
    recommendedModels: { image: "nano-banana-pro", video: null },
    format: "animation",
    sampleTopic: "a little hedgehog who is afraid of the dark makes a firefly friend",
    keywords: ["watercolor", "storybook", "kids", "children", "bedtime", "picture book"],
  },
  {
    id: "comic-motion",
    name: "Comic / graphic-novel motion",
    description: "Inked graphic-novel panels with halftone texture, animated with pans and punch-in zooms.",
    category: "narrated",
    promptPrefix: "Graphic novel panel, bold ink lines, halftone dots, dramatic comic-book lighting, dynamic composition, limited vivid palette",
    negative: "photorealistic, 3d render, speech bubbles with text, watermark",
    pipeline: {
      mode: "stills",
      captions: { enabled: true, style: "comic caption boxes, bold uppercase", position: "top" },
      narration: { enabled: true, voice: "gritty, punchy narrator", tone: "dramatic", wpm: 155 },
      cutRhythm: "medium",
      musicStyle: "driving hybrid orchestral with synth pulses",
    },
    recommendedModels: { image: "nano-banana-pro", video: null },
    format: "short_film",
    sampleTopic: "a masked courier delivers a package that is ticking",
    keywords: ["comic", "graphic novel", "comic book", "motion comic"],
  },
  {
    id: "noir",
    name: "Noir",
    description: "High-contrast black and white, venetian-blind shadows, smoke and rain.",
    category: "live_action",
    promptPrefix: "Black and white film noir, high contrast chiaroscuro lighting, venetian blind shadows, smoke, wet streets, 1940s atmosphere",
    negative: "color, cartoon, text, watermark, modern objects",
    pipeline: {
      mode: "video",
      captions: NO_CAPTIONS,
      narration: { enabled: true, voice: "world-weary hard-boiled narrator", tone: "cynical and moody", wpm: 145 },
      cutRhythm: "slow",
      musicStyle: "smoky jazz with muted trumpet and upright bass",
    },
    recommendedModels: { image: "nano-banana-pro", video: "kling-4" },
    format: "short_film",
    sampleTopic: "a private eye takes a case from a client who doesn't exist",
    keywords: ["noir", "film noir", "hard-boiled"],
  },
  {
    id: "retro-vhs",
    name: "Retro VHS",
    description: "1980s camcorder footage: tracking lines, chroma bleed, warm overexposed highlights.",
    category: "live_action",
    promptPrefix: "1980s VHS camcorder footage, analog tracking lines, chroma bleed, soft focus, warm overexposed highlights, timestamp-free",
    negative: "modern digital sharpness, text, watermark, cartoon",
    pipeline: { mode: "video", captions: NO_CAPTIONS, narration: NO_NARRATION, cutRhythm: "medium", musicStyle: "retro synthwave with analog drums" },
    recommendedModels: { image: "nano-banana-pro", video: "kling-4" },
    format: "short_film",
    sampleTopic: "a summer night at an abandoned roller rink",
    keywords: ["vhs", "retro", "80s", "1980s", "camcorder", "found footage", "analog"],
  },
  {
    id: "3d-animated-family",
    name: "3D animated family film",
    description: "Polished 3D feature-animation look: soft subsurface skin, big expressive eyes, warm lighting.",
    category: "animation",
    promptPrefix: "Polished 3D animated family feature film still, stylized characters with expressive eyes, soft global illumination, vibrant warm colors",
    negative: "photorealistic, 2d, anime, text, watermark, known animated characters",
    pipeline: { mode: "video", captions: NO_CAPTIONS, narration: NO_NARRATION, cutRhythm: "medium", musicStyle: "uplifting orchestral adventure score" },
    recommendedModels: { image: "nano-banana-pro", video: "kling-4" },
    format: "animation",
    sampleTopic: "a tiny robot tries to return a lost balloon to its owner",
    keywords: ["3d", "3d animated", "pixar", "family film", "cgi"],
  },
  {
    id: "vertical-short",
    name: "Vertical short (9:16)",
    description: "Hook-first vertical social video: fast cuts, bold word-by-word captions, energetic voice-over.",
    category: "social",
    promptPrefix: "Vertical 9:16 social video frame, bold subject centered, vivid punchy colors, high clarity",
    negative: "text, watermark, letterboxing, blurry",
    pipeline: {
      mode: "video",
      captions: { enabled: true, style: "bold white word-by-word with black outline", position: "middle" },
      narration: { enabled: true, voice: "energetic, confident young voice", tone: "punchy", wpm: 180 },
      cutRhythm: "fast",
      musicStyle: "trending upbeat electronic beat",
    },
    recommendedModels: { image: "nano-banana-2", video: "kling-4-flash" },
    aspectRatio: "9:16",
    format: "ugc_ad",
    sampleTopic: "three facts about octopuses that sound fake",
    keywords: ["vertical", "short", "shorts", "tiktok", "reels", "9:16", "social"],
  },
  {
    id: "music-video-montage",
    name: "Music video montage",
    description: "Rhythm-first montage: striking images cut to the beat, no dialogue.",
    category: "music",
    promptPrefix: "Stylized music video shot, bold color lighting, lens flares, dynamic composition, high energy",
    negative: "text, watermark, static boring framing",
    pipeline: { mode: "video", captions: NO_CAPTIONS, narration: NO_NARRATION, cutRhythm: "fast", musicStyle: "driving electronic pop with a big chorus" },
    recommendedModels: { image: "nano-banana-pro", video: "seedance-2.5" },
    format: "music_video",
    sampleTopic: "neon city at night, dancers on rooftops",
    keywords: ["music video", "montage", "beat", "mv"],
  },
  {
    id: "illustrated-history",
    name: "Illustrated history",
    description: "Detailed period illustrations with maps and portraits, guided by a lively history narrator.",
    category: "narrated",
    promptPrefix: "Detailed historical illustration, period costume and architecture, muted earthy palette, engraved-ink and wash texture",
    negative: "anachronisms, modern objects, text, watermark, photorealistic",
    pipeline: {
      mode: "stills",
      captions: { enabled: true, style: "classic serif captions", position: "bottom" },
      narration: { enabled: true, voice: "lively, articulate history narrator", tone: "curious and vivid", wpm: 155 },
      cutRhythm: "medium",
      musicStyle: "period-inspired strings and percussion",
    },
    recommendedModels: { image: "nano-banana-pro", video: null },
    format: "documentary",
    sampleTopic: "how a lost camel caravan founded a city",
    keywords: ["illustrated history", "history explainer", "illustration", "illustrated"],
  },
  {
    id: "pixel-art",
    name: "Pixel art",
    description: "16-bit pixel-art scenes with limited palettes and parallax motion.",
    category: "animation",
    promptPrefix: "16-bit pixel art scene, limited retro palette, crisp pixels, parallax layers, video game aesthetic",
    negative: "photorealistic, smooth gradients, blurry, text, watermark",
    pipeline: { mode: "video", captions: NO_CAPTIONS, narration: NO_NARRATION, cutRhythm: "medium", musicStyle: "chiptune adventure theme" },
    recommendedModels: { image: "nano-banana-pro", video: "kling-4" },
    format: "animation",
    sampleTopic: "a knight and a frog cross a pixel desert",
    keywords: ["pixel", "pixel art", "8-bit", "16-bit", "retro game"],
  },
];

export function getStyle(id: string | null | undefined): StyleDef | undefined {
  if (!id) return undefined;
  return STYLES.find((s) => s.id === id);
}

/** Best style for free text ("make it anime" -> anime). Longest keyword match wins. */
export function matchStyle(text: string): StyleDef | undefined {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9:&+-]+/g, " ")} `;
  let best: { style: StyleDef; len: number } | undefined;
  for (const s of STYLES) {
    for (const k of [s.id.replace(/-/g, " "), s.name.toLowerCase(), ...s.keywords]) {
      const needle = ` ${k.toLowerCase().replace(/[^a-z0-9:&+-]+/g, " ").trim()} `;
      if (needle.trim() && t.includes(needle) && (!best || needle.length > best.len)) best = { style: s, len: needle.length };
    }
  }
  return best?.style;
}

export function isStillsStyle(settings: Pick<ProductionSettings, "styleId"> | null | undefined): boolean {
  return getStyle(settings?.styleId)?.pipeline.mode === "stills";
}

/** Style text for prompts: the style's look-book prefix plus the user's free-text style. */
export function styleText(prod: { style?: string | null; settings: Pick<ProductionSettings, "styleId"> }): string | null {
  const s = getStyle(prod.settings.styleId);
  const parts = [s?.promptPrefix, prod.style?.trim()].filter((x): x is string => !!x);
  return parts.length ? parts.join(". ") : null;
}

/**
 * Settings that follow the style: narration needs dialogue audio, captions turn subtitles on
 * and burn them in. Picking a style without captions turns burning off again.
 */
export function applyStyleToSettings(settings: ProductionSettings, styleId: string | null | undefined): ProductionSettings {
  const style = getStyle(styleId);
  if (!style) return { ...settings, styleId: undefined };
  const p = style.pipeline;
  return {
    ...settings,
    styleId: style.id,
    audio: {
      ...settings.audio,
      dialogue: p.narration.enabled ? true : settings.audio.dialogue,
      subtitles: p.captions.enabled || settings.audio.subtitles,
    },
    render: { ...settings.render, burnSubtitles: p.captions.enabled },
  };
}

/** Rewrite the bible's look-book for a style switch (future frames follow the new look). */
export function applyStyleToBible(bible: StoryBible, styleId: string): StoryBible {
  const style = getStyle(styleId);
  if (!style) return bible;
  const n = style.pipeline.narration;
  // Narrated styles need an (unseen) narrator in the cast for the writers to give lines to.
  const characters =
    n.enabled && !bible.characters.some((c) => c.key === NARRATOR_KEY)
      ? [...bible.characters, { key: NARRATOR_KEY, name: "Narrator", role: "narrator", appearance: "unseen narrator (voice only, never on screen)", wardrobe: "none", personality: n.tone, voice: { description: n.voice } }]
      : bible.characters;
  return {
    ...bible,
    characters,
    visualStyle: { ...bible.visualStyle, summary: style.promptPrefix, negative: [style.negative, bible.visualStyle.negative].filter(Boolean).join(", ").slice(0, 1500) },
    music: { ...bible.music, style: style.pipeline.musicStyle },
  };
}

const AVG_SHOT_SEC: Record<CutRhythm, number> = { slow: 6, medium: 4.5, fast: 2.5 };

/**
 * Overlay a style onto the production's storytelling format for the planner. Narrated
 * styles need a narrator even when no format is set, so they start from the default format.
 * Video styles without narration leave the format (or its absence) untouched.
 */
export function styleFormatOverlay(spec: FormatSpec | null, styleId: string | null | undefined): FormatSpec | null {
  const style = getStyle(styleId);
  if (!style) return spec;
  const p = style.pipeline;
  if (!spec && !p.narration.enabled && !p.captions.enabled) return null;
  const base: FormatSpec = spec ?? structuredClone(DEFAULT_FORMAT_SPEC);
  return {
    ...base,
    name: spec ? base.name : style.name,
    narration: p.narration.enabled ? { ...base.narration, enabled: true, voice: p.narration.voice, tone: p.narration.tone, wpm: p.narration.wpm, pov: base.narration.pov === "none" ? "third" : base.narration.pov } : base.narration,
    dialogue: spec ? base.dialogue : p.narration.enabled ? { style: "rare, short on-screen lines; the narrator carries the story", density: "sparse" } : base.dialogue,
    visual: {
      ...base.visual,
      look: style.promptPrefix,
      shotLengthAvgSec: spec ? base.visual.shotLengthAvgSec : AVG_SHOT_SEC[p.cutRhythm],
    },
    editing: {
      ...base.editing,
      cutRhythm: spec ? base.editing.cutRhythm : p.cutRhythm === "slow" ? "slow dissolves timed to the narration" : p.cutRhythm === "fast" ? "fast cuts on the beat" : base.editing.cutRhythm,
      transitions: spec ? base.editing.transitions : p.cutRhythm === "slow" ? ["dissolve", "cut"] : base.editing.transitions,
      captions: p.captions.enabled ? { enabled: true, position: p.captions.position, style: p.captions.style } : base.editing.captions,
    },
    music: spec ? base.music : { ...base.music, style: p.musicStyle },
  };
}

/** Public catalog entry (GET /api/v1/styles). */
export interface StyleDTO extends Omit<StyleDef, "keywords"> {
  previewUrl: string | null;
}
