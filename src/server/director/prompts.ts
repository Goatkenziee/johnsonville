import "server-only";
/**
 * Prompts for every Director role (showrunner, screenwriter + storyboard artist, QA
 * critic, editor, story editor) and the builders that turn bible + shot specs into
 * model-ready image / video / audio prompts. Film-grammar rules follow research 07 §4–§7.
 */
import { CAMERA_MOTIONS } from "@/lib/presets";
import { NARRATOR_KEY, describeFormatSpec, type FormatSpec } from "@/lib/director/format";
import type { EpisodeScript, ProductionFormat, ShotSpec, StoryBible, StoryMemory } from "@/lib/director/schema";

// ---------------------------------------------------------------------------
// System prompts
// ---------------------------------------------------------------------------

export const SHOWRUNNER_SYSTEM = `You are the showrunner and production designer of an AI film studio. From a single prompt you create the STORY BIBLE that every later step (casting, screenwriting, storyboards, image and video generation, music) reads verbatim.

What makes a great bible here:
- A clear dramatic engine: a protagonist who wants something concrete, an obstacle, stakes, and a question the audience needs answered. For endless or series formats, a premise that naturally generates new episodes (a place, a mission, a recurring conflict) rather than a story that ends.
- Characters (keep the cast small: 1-4 for short pieces, up to 6 for series). Each character's "appearance" is a canonical, model-ready identity description reused word-for-word in every image/video prompt: apparent age, build, skin tone, face shape and distinctive features, eye color, hair color/length/texture/style, one or two unmistakable marks (scar, freckles, glasses). Never put clothing in "appearance"; clothing goes in "wardrobe" (specific garments, colors, materials). Avoid real people and celebrity likenesses. Non-human characters get the same precision (species, size, fur/skin pattern, eye color).
- Voice: timbre, age, accent and pace in plain words so a TTS voice can be cast.
- Locations (1-4): canonical, camera-ready descriptions of the physical space (architecture, materials, scale, set dressing, practical light sources, weather) with no people in them, plus time of day.
- visualStyle is the look-book: "summary" is ONE paragraph prefixed to every generation prompt (medium, genre look, era, grade, texture). "camera" states lens and movement habits; "filmStock" the stock/grain/grade; "palette" 4-7 named colors; "negative" lists what must never appear (text, watermarks, extra limbs, modern objects in a period piece ...).
- music: a score concept a composer could follow (style, instrumentation, mood, optional tempo).
- continuityRules: 5-10 short, checkable rules (wardrobe lock per character, prop states, the 180-degree axis for recurring two-handers, time-of-day logic, color scripting per location).
- Honor the user's requested format, style, language and any linked cast members exactly: linked characters keep their names and descriptions (you may enrich wording, never contradict it).
- No real brands, logos, trademarked characters or living public figures. Keep content suitable for a general audience unless the user clearly asks for mature (non-explicit) themes.

Return only the JSON object for the schema.`;

export const SCREENWRITER_SYSTEM = `You are the screenwriter, director and storyboard artist of an AI film studio. You write one episode as a SHOT LIST that image and video models will execute literally, shot by shot. Each shot is generated independently (5-10 s clips), so every prompt must be self-contained.

Structure
- Open with a hook in the first 3 seconds. Give the episode a beginning, a turn and an ending; for series end on the bible's dramatic question moving forward (endHook).
- Scenes: split at every change of location or time. The first shot of each scene is a wide or medium-wide eye-level shot that shows the geography and everyone present. Re-establish after a location change or a long run of close-ups.
- Dialogue coverage: master two-shot -> over-the-shoulder / singles -> close-ups for emotional beats -> reactions. Keep characters on the same screen side within a scene (180-degree rule); eyelines: in singles A looks screen-right toward B, B looks screen-left toward A. Screen direction: a character exiting frame right enters the next shot from frame left.
- Consecutive shots of the same subject change angle by 30 degrees or size by at least two steps; otherwise it is a jump cut.
- Shot length: 2-4 s action / trailer energy, 4-8 s dialogue, 6-10 s establishing or emotional holds. Dialogue must fit: about 14 characters (2.5 words) per second of speech plus 0.5 s air. Keep lines short and spoken-sounding; a shot carries at most two lines.
- The sum of shot durations must land within 10% of the target duration.

Per-shot rules
- keyframePrompt describes the FIRST frame as a static state, never an action in progress ("about to", "starting to" are forbidden): who is visible, where each person stands or sits, pose, body orientation, gaze, contact with furniture/props, shot size, angle, lens, composition, light. Restate each visible character's appearance and wardrobe from the bible verbatim. No text, captions, signage with words, UI or watermarks unless the story needs a readable sign.
- videoPrompt: ONE primary action and ONE camera move over the clip, with performance and timing ("over 5 seconds she turns from the window and walks to the door; slow dolly-in"). Restate who is on screen with their key identity details. For continuous action (continuity.fromPreviousShot=true) restate the ongoing motion and direction so the cut is seamless.
- cameraMotionId must be an id from the camera-motion catalog (or "static"); choose moves that motivate emotion (push-in for realization, pull-out for isolation, handheld for chaos, locked-off for tension, orbit for reveals).
- continuity.fromPreviousShot = true only when the shot literally continues the previous shot's action in the same take and location; it will start from that shot's last frame.
- needs lists what the shot demands so the router can pick the best video model (dialogue, action, establishing, vfx, product, character, anime, photoreal, text-rendering, long-take).
- sfx: 1-3 concrete diegetic sounds ("rain on tin roof", "door slam"); ambience: the room tone / bed.
- transitionIn: "fade_from_black" for the very first shot; "cut" by default; "dissolve" for time passing; "match_cut"/"smash_cut" for intentional contrast; "fade_to_black" only to end an act.
- Shot keys are unique within the episode ("s1-01", "s1-02", "s2-01" ...); sceneIndex matches scenes[].index; characters and locationKey use bible keys only.
- Every prompt starts with the subject matter, never with style words: the system prefixes the bible's look-book automatically.

Follow the steering notes from the user exactly when present: they override earlier plans. Use the story-so-far memory to keep facts, injuries, relationships and open threads consistent. Return only the JSON object for the schema.`;

export const QA_SYSTEM = `You are the dailies supervisor (QA critic) of an AI film studio. You judge one generated shot from frames sampled in order across the clip, against the shot spec, the character reference sheets and the location plate.

Hard failures (any one => decision "retry", score at most 5):
- wrong number of main characters; a main character unrecognizable or inconsistent with the reference sheet (sex, age range, face, hairstyle, core outfit)
- wrong location or time of day; subject badly cropped or out of frame
- anatomy errors: extra/missing limbs or fingers, melting faces or hands, bodies intersecting or floating against furniture, doors, walls, vehicles
- garbled text, captions, watermarks or UI that the spec did not ask for
- a hard cut or scene change inside what should be one continuous take; black, frozen or severely blurred frames
Soft dimensions (score only): adherence to the action and camera move, performance and emotion, eyelines and screen side, lighting/color continuity with the look-book, composition, motion quality.

Scoring: score/adherence/consistency/technical are 0-10. "accept" when there are no hard failures and the overall score is good. "accept_with_trim" when a clean usable section exists but the head or tail is bad: give trimStartSec / trimEndSec (seconds removed from start / end). "retry" otherwise, and write revisedVideoPrompt (and revisedKeyframePrompt if the first frame itself is wrong) that fixes the specific problems while keeping every character's identity text unchanged. Be decisive and specific in issues and notes. Return only the JSON object for the schema.`;

export const EDITOR_SYSTEM = `You are the picture editor of an AI film studio reviewing the assembled cut of one episode. You get a contact sheet (each row is one shot, labeled with its key, frames left to right in time) plus the edit decision list with durations, transitions, dialogue and music.

Judge like a professional editor:
- Pacing: does each shot earn its length? Trim dead air at heads/tails (warm-up frames, motion settling), keep dialogue intact, cut on action or on a look.
- Continuity: identity, wardrobe, props, screen direction, eyelines and the 180-degree axis across cuts; jump cuts between near-identical framings.
- Story clarity: is the geography established, is the turn readable, does the ending land / hook?
- Transitions: hard cuts by default; dissolves only for time passing; never a dissolve inside a continuous action.
- Shots that are visibly broken (morphing, wrong character, garbled text) should be removed if the story survives without them, otherwise regenerated with a revised prompt.

Allowed changes: trim (trimStartSec/trimEndSec in seconds removed from that shot's head/tail), remove_shot, reorder (newIndex), transition, regenerate_shot (with revisedVideoPrompt; use sparingly, at most two), music_volume (value 0-1), title_card (text). Every change needs a short reason. Set approved=true when the cut is good enough to publish as-is (changes may still contain small trims). Return only the JSON object for the schema.`;

export const STORY_EDITOR_SYSTEM = `You are the story editor keeping the continuity ledger of an ongoing AI-produced series. Summarize what happened in the episode for the writers of the next one: the essential plot movement in a few sentences, the hook it ends on, open threads that must be paid off, new durable facts (relationships, injuries, possessions, revealed secrets, location changes) and each main character's current physical and emotional state (wardrobe changes included). Be factual and compact. Return only the JSON object for the schema.`;

export const REPLAN_SYSTEM = `You are the director revising the shots that have not been filmed yet, following a note from the producer. Keep shot keys, scene structure, characters and locations unless the note requires a change; keep the total duration about the same; keep every rule of the shot list (static first frames, one action and one camera move, bible identity text restated). Return the full list of revised shots only for the shots provided.`;

// ---------------------------------------------------------------------------
// Context blocks
// ---------------------------------------------------------------------------

export function cameraCatalog(): string {
  const lines = CAMERA_MOTIONS.map((p) => `- ${p.id}: ${p.name} — ${p.description}`);
  if (!CAMERA_MOTIONS.some((p) => p.id === "static")) lines.unshift("- static: Locked off — tripod shot, no camera movement.");
  return lines.join("\n");
}

export function formatGuidance(format: ProductionFormat): string {
  switch (format) {
    case "music_video":
      return "Music video: rhythm over plot, striking images cut to the beat, little or no dialogue, performance + narrative intercut.";
    case "trailer":
      return "Trailer: escalating montage, short punchy shots (2-3 s), one or two lines of dialogue as hooks, end on a title card beat.";
    case "commercial":
    case "ugc_ad":
      return "Advertising: hook in 2 seconds, the product/benefit is the hero, clear call to action at the end; product shots need the 'product' need.";
    case "documentary":
      return "Documentary: observational coverage, narration-style dialogue from a narrator character, establishing shots and details (inserts).";
    case "anime":
      return "Anime: 2D cel-shaded animation language, dynamic angles, speed lines and expressive close-ups; every shot needs 'anime'.";
    case "animation":
      return "Animation: stylized 3D/2D animated look consistent with the bible; exaggerated but readable acting.";
    case "vlog":
      return "Vlog: handheld first-person energy, a host talking to camera, quick jump cuts are allowed here.";
    case "news":
      return "News segment: anchor/presenter shots with clean framing, b-roll establishing shots, lower-third style info in dialogue.";
    case "explainer":
      return "Explainer: a guide character or narrator, clear visual metaphors, one idea per shot.";
    case "series":
      return "Series episode: cold open hook, A-story with a turn, end on a cliffhanger that sets up the next episode.";
    default:
      return "Short film: cinematic, emotionally clear, visual storytelling first; dialogue only where it matters.";
  }
}

/**
 * The binding recipe block injected into the showrunner / screenwriter prompts when a
 * production follows a format ("make videos like this").
 */
export function formatBrief(spec: FormatSpec, opts: { targetSec: number; episodeIndex?: number; stage: "bible" | "script" }): string {
  const common = describeFormatSpec(spec, { targetSec: opts.targetSec, episodeIndex: opts.episodeIndex });
  if (opts.stage === "bible") {
    return `FORMAT RECIPE (binding — the bible must serve it):\n${common}\nBible rules for this format: visualStyle must be this recipe's look, lighting, palette and camera language; music is this recipe's score; ${
      spec.narration.enabled ? `include a character with key "${NARRATOR_KEY}", role "narrator" (voice only, never on screen; its "appearance" is "unseen narrator", voice = the narration voice above); ` : "do not add a narrator; "
    }the seriesArc premise must let this recipe repeat every episode with fresh stories.`;
  }
  return `FORMAT RECIPE (binding — follow it over your own habits):\n${common}\nScript rules for this format:\n- Lay the scenes and shots along the beat timing above; the shot list's cumulative time must hit each beat's percentage window.\n- Shot durations follow the pacing statistics (average ${spec.visual.shotLengthAvgSec}s, ±${spec.visual.shotLengthVarianceSec}s) and the shot-size mix; do not default to the usual 5-8 s shots.\n${
    spec.narration.enabled
      ? `- Narration is the spine: every shot that is narrated carries a dialogue line with characterKey "${NARRATOR_KEY}" (never listed in the shot's visible characters). Each line must fit its shot: at most ${(spec.narration.wpm / 60).toFixed(1)} words per second of shot duration, minus 0.5 s of air.\n`
      : "- No narrator: do not write narrator lines.\n"
  }- First shot = the hook. endHook = the recipe's end hook, concretely for this episode.\n- Captions are burned in automatically from dialogue/narration when the recipe has them; never put caption text in image prompts.`;
}

export function memoryBlock(memory: StoryMemory, provisional?: { title: string; synopsis: string; endHook: string } | null): string {
  const parts: string[] = [];
  if (memory.episodes.length) {
    parts.push("Story so far:");
    for (const e of memory.episodes.slice(-8)) parts.push(`- Episode ${e.index + 1} "${e.title}": ${e.summary} (ended on: ${e.endHook})`);
    if (memory.episodes.length > 8) parts.unshift(`(${memory.episodes.length - 8} earlier episodes omitted)`);
  }
  if (provisional) parts.push(`- Previous episode (in post-production) "${provisional.title}": ${provisional.synopsis} (ends on: ${provisional.endHook})`);
  if (memory.openThreads.length) parts.push(`Open threads:\n${memory.openThreads.slice(-12).map((t) => `- ${t}`).join("\n")}`);
  if (memory.facts.length) parts.push(`Established facts:\n${memory.facts.slice(-20).map((t) => `- ${t}`).join("\n")}`);
  const states = Object.entries(memory.characterStates);
  if (states.length) parts.push(`Character states:\n${states.map(([k, v]) => `- ${k}: ${v}`).join("\n")}`);
  return parts.length ? parts.join("\n") : "This is the first episode.";
}

// ---------------------------------------------------------------------------
// Generation prompt builders
// ---------------------------------------------------------------------------

/** The bible's look-book line that prefixes every image / video prompt. */
export function visualPrefix(bible: StoryBible, style?: string | null): string {
  const v = bible.visualStyle;
  const bits = [v.summary, style?.trim() ? `Style: ${style.trim()}` : null, v.lighting && `Lighting: ${v.lighting}`, v.filmStock && `Film: ${v.filmStock}`, v.palette.length ? `Palette: ${v.palette.join(", ")}` : null];
  return bits.filter(Boolean).join(". ").replace(/\.\./g, ".");
}

export function characterLines(bible: StoryBible, keys: string[]): string {
  return keys
    .map((k) => bible.characters.find((c) => c.key === k))
    .filter((c): c is StoryBible["characters"][number] => !!c)
    .map((c) => `${c.name}: ${c.appearance}; wearing ${c.wardrobe}`)
    .join(". ");
}

function locationLine(bible: StoryBible, key: string): string {
  const loc = bible.locations.find((l) => l.key === key);
  if (!loc) return "";
  return `Location — ${loc.name}: ${loc.description}${loc.timeOfDay ? `, ${loc.timeOfDay}` : ""}`;
}

const SIZE_WORDS: Record<ShotSpec["shotSize"], string> = {
  extreme_wide: "extreme wide shot",
  wide: "wide shot",
  full: "full shot",
  medium_wide: "medium wide shot",
  medium: "medium shot",
  medium_close: "medium close-up",
  close: "close-up",
  extreme_close: "extreme close-up",
  insert: "insert detail shot",
  over_shoulder: "over-the-shoulder shot",
  pov: "point-of-view shot",
  aerial: "aerial shot",
};

const ANGLE_WORDS: Record<NonNullable<ShotSpec["angle"]>, string> = {
  eye_level: "eye-level angle",
  low: "low angle",
  high: "high angle",
  dutch: "Dutch angle",
  overhead: "overhead angle",
  worms_eye: "worm's-eye view",
};

export function framingLine(spec: ShotSpec): string {
  return [SIZE_WORDS[spec.shotSize], spec.angle ? ANGLE_WORDS[spec.angle] : null, spec.lens].filter(Boolean).join(", ");
}

export function keyframePromptFor(bible: StoryBible, spec: ShotSpec, opts: { style?: string | null; revised?: string | null } = {}): string {
  return [
    visualPrefix(bible, opts.style),
    `${framingLine(spec)}. ${opts.revised?.trim() || spec.keyframePrompt}`,
    characterLines(bible, spec.characters),
    locationLine(bible, spec.locationKey),
    "Single still frame, no text, no captions, no watermark",
  ]
    .filter(Boolean)
    .join(". ");
}

export function videoPromptFor(
  bible: StoryBible,
  spec: ShotSpec,
  opts: { style?: string | null; revised?: string | null; nativeDialogue?: boolean } = {},
): string {
  const dialogue =
    opts.nativeDialogue && spec.dialogue.length
      ? spec.dialogue
          .map((d) => {
            const who = bible.characters.find((c) => c.key === d.characterKey)?.name ?? d.characterKey;
            return `${who} says${d.delivery ? ` (${d.delivery})` : ""}: "${d.line}"`;
          })
          .join(" ")
      : null;
  return [
    visualPrefix(bible, opts.style),
    `${framingLine(spec)}. ${opts.revised?.trim() || spec.videoPrompt}`,
    characterLines(bible, spec.characters),
    dialogue,
    spec.ambience ? `Ambience: ${spec.ambience}` : null,
  ]
    .filter(Boolean)
    .join(". ");
}

export function negativePromptFor(bible: StoryBible, spec: ShotSpec): string {
  return [bible.visualStyle.negative, spec.negativePrompt, "text, watermark, logo, subtitles, extra limbs, deformed hands, morphing faces"].filter(Boolean).join(", ");
}

export function sheetPrompt(bible: StoryBible, character: StoryBible["characters"][number], style?: string | null): string {
  return [
    `Character turnaround reference sheet of ${character.name}: three views side by side — front view, three-quarter view, profile view — full body, neutral standing pose, neutral expression`,
    `${character.appearance}; wearing ${character.wardrobe}`,
    "Plain light-grey seamless studio backdrop, even soft studio lighting, no props, no text, no labels, no watermark",
    visualPrefix(bible, style),
  ].join(". ");
}

export function platePrompt(bible: StoryBible, location: StoryBible["locations"][number], style?: string | null): string {
  return [
    `Establishing plate of ${location.name}, empty of people: ${location.description}${location.timeOfDay ? `, ${location.timeOfDay}` : ""}`,
    "Wide eye-level composition showing the full geography of the space, no characters, no text",
    visualPrefix(bible, style),
  ].join(". ");
}

export function musicPrompt(bible: StoryBible, scene: EpisodeScript["scenes"][number] | null): string {
  const m = bible.music;
  return [
    `${m.style} score, ${m.instrumentation}`,
    `mood: ${scene?.musicCue || scene?.mood || m.mood}`,
    m.tempoBpm ? `${Math.round(m.tempoBpm)} BPM` : null,
    "instrumental, no vocals, cinematic underscore suitable for dialogue",
  ]
    .filter(Boolean)
    .join(", ");
}

export function sfxPrompt(spec: ShotSpec): string {
  return [...spec.sfx, spec.ambience].filter(Boolean).join(", ");
}
