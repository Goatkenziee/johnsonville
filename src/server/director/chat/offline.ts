/**
 * Offline intent parser for the Director chat (no ANTHROPIC_API_KEY): maps common requests
 * to the same tools Claude would call, so the "talk to the movie" loop works in demos with
 * zero keys. Pure (no I/O) and deterministic.
 *
 *   music / mood words              -> change_music
 *   shorter / longer / cut / trim   -> edit_episode trim
 *   remove / delete shot N          -> edit_episode remove
 *   regenerate / redo shot N        -> regenerate_shot
 *   anime / cinematic / stick figure-> set_series_options style
 *   image / poster / picture of     -> generate_image
 *   video / clip of                 -> generate_video
 *   voice                           -> change_voice
 *   add a scene                     -> add_scene
 *   pause / resume / stop / next    -> control
 *   series / infinite / N-sec eps   -> set_series_options
 *   subtitles, grade, speed, title  -> edit_episode
 *   anything else                   -> steer_story
 */
import { listModels, type ModelDef } from "@/lib/models";
import { STYLES, matchStyle } from "@/lib/director/styles";
import type { ColorGrade } from "./timeline-ops";

export interface PlannedCall {
  name: string;
  input: Record<string, unknown>;
}

export interface IntentContext {
  /** Bible characters (keys + names) for voice requests. */
  characters: Array<{ key: string; name: string }>;
  /** Number of the episode the user is looking at (1-based), when known. */
  currentEpisode?: number;
  /** Model the user picked in the composer. */
  modelId?: string | null;
  /** Attached assets. */
  assetIds?: string[];
}

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, last: -1 };

function num(token: string | undefined): number | undefined {
  if (!token) return undefined;
  const n = Number(token);
  if (Number.isFinite(n)) return n;
  return NUMBER_WORDS[token.toLowerCase()];
}

const NUM = "(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
const ORD = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last)";

function findRef(text: string, noun: "shot" | "scene" | "episode"): number | undefined {
  const a = new RegExp(`\\b${noun}\\s*(?:#|no\\.?|number)?\\s*${ORD}\\b`, "i").exec(text);
  if (a) return num(a[1]);
  const b = new RegExp(`\\b${ORD}\\s+${noun}\\b`, "i").exec(text);
  return b ? num(b[1]) : undefined;
}

function seconds(text: string): number | undefined {
  const m = new RegExp(`${NUM}\\s*(seconds?|secs?|s|minutes?|mins?|m)\\b`, "i").exec(text);
  if (!m) return undefined;
  const n = num(m[1]);
  if (n === undefined) return undefined;
  return /^m/i.test(m[2]!) ? n * 60 : n;
}

/** A catalog model named in the text ("use nano banana", "with kling 4", "veo"). */
export function mentionedModel(text: string, modality?: ModelDef["modality"]): ModelDef | undefined {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9.]+/g, " ")} `;
  let best: { m: ModelDef; len: number } | undefined;
  for (const m of listModels()) {
    if (modality && m.modality !== modality) continue;
    for (const alias of [m.id.replace(/-/g, " "), m.name.toLowerCase().replace(/[^a-z0-9.]+/g, " ")]) {
      const a = ` ${alias.trim()} `;
      if (a.trim().length >= 3 && t.includes(a) && (!best || a.length > best.len)) best = { m, len: a.length };
    }
  }
  return best?.m;
}

const MUSIC_WORDS = /\b(music|score|soundtrack|song|melody|tune|beat|instrumental|bgm)\b/i;
const MOODS: Array<[RegExp, string]> = [
  [/\bdark(er)?\b|\bominous\b|\bsinister\b|\bgrim\b/i, "darker, ominous, brooding"],
  [/\bhappi(er)?\b|\bhappy\b|\bupbeat\b|\bcheerful\b|\bjoyful\b/i, "upbeat, joyful, bright"],
  [/\bsad(der)?\b|\bmelanchol/i, "melancholic, bittersweet"],
  [/\bepic\b|\bbigger\b|\bheroic\b/i, "epic, heroic, soaring"],
  [/\btense\b|\bsuspense/i, "tense, suspenseful"],
  [/\bcalm(er)?\b|\bchill\b|\brelax|\bsoft(er)?\b|\bgentle\b/i, "calm, gentle, relaxed"],
  [/\bscar(y|ier)\b|\bcreepy\b|\bhorror\b/i, "eerie, unsettling, horror"],
  [/\bromantic\b/i, "romantic, warm, tender"],
  [/\benerg(y|etic)\b|\bhype\b|\bintense\b/i, "energetic, driving, intense"],
];
const INSTRUMENTS = ["piano", "strings", "synth", "synthwave", "orchestra", "orchestral", "guitar", "jazz", "lofi", "lo-fi", "rock", "electronic", "choir", "drums", "hip hop", "hip-hop", "violin", "cello", "ambient", "trap", "techno", "folk", "chiptune"];

function musicIntent(text: string, episodeNumber: number | undefined): PlannedCall | null {
  if (!MUSIC_WORDS.test(text)) return null;
  const input: Record<string, unknown> = {};
  if (episodeNumber) input.episodeNumber = episodeNumber;
  const scene = findRef(text, "scene");
  if (scene && scene > 0) input.sceneNumber = scene;
  const loud = /\b(louder|turn (it |the music )?up|more music)\b/i.test(text);
  const quiet = /\b(quieter|softer volume|turn (it |the music )?down|lower the music|less music|too loud)\b/i.test(text);
  if (/\b(no music|remove (the )?music|mute (the )?music|without music)\b/i.test(text)) input.volume = 0;
  else if (loud) input.volume = 0.6;
  else if (quiet) input.volume = 0.18;
  const mood = MOODS.find(([re]) => re.test(text));
  if (mood) input.mood = mood[1];
  const inst = INSTRUMENTS.filter((i) => new RegExp(`\\b${i.replace(/-/g, "[- ]?")}\\b`, "i").test(text));
  if (inst.length) input.instrumentation = inst.join(", ");
  if (/\bfaster\b|\bquicker tempo\b/i.test(text)) input.tempoBpm = 135;
  else if (/\bslower\b/i.test(text)) input.tempoBpm = 75;
  const style = /\b(?:like|style of|in the style)\s+([a-z0-9 ,'-]{3,60})/i.exec(text);
  if (style) input.style = style[1]!.trim();
  // A bare "make the music X" with no recognised words still regenerates with that wording.
  if (!input.mood && !input.instrumentation && input.volume === undefined && !input.tempoBpm && !input.style) input.mood = text.replace(MUSIC_WORDS, "").replace(/\b(make|the|please|change|it|a bit|more)\b/gi, " ").replace(/\s+/g, " ").trim() || "different";
  return { name: "change_music", input };
}

const GRADE_WORDS: Array<[RegExp, ColorGrade]> = [
  [/\bblack[- ]and[- ]white\b|\bb&w\b|\bmonochrome\b|\bgr[ae]yscale\b/i, "black_and_white"],
  [/\bwarm(er)?\b/i, "warm"],
  [/\bcool(er)?\b|\bcold(er)?\b|\bblu(e|er) (tint|tone)\b/i, "cool"],
  [/\bvivid\b|\bmore colou?rful\b|\bsaturated\b|\bpop\b/i, "vivid"],
  [/\bmuted\b|\bdesaturat/i, "muted"],
  [/\bvintage\b|\bfaded\b/i, "vintage"],
  [/\bbright(er)?\b/i, "bright"],
  [/\bdark(er)? (look|grade|image|picture|colou?rs?)\b|\bmoodier\b/i, "dark"],
];

/** Parse one chat message into tool calls (never empty: falls back to steer_story). */
export function parseIntents(rawText: string, ctx: IntentContext): PlannedCall[] {
  const text = rawText.trim();
  const lower = text.toLowerCase();
  const ep = findRef(text, "episode");
  const episodeNumber = ep && ep > 0 ? ep : ctx.currentEpisode;
  const shot = findRef(text, "shot");
  const scene = findRef(text, "scene");
  const calls: PlannedCall[] = [];
  const withEp = (input: Record<string, unknown>) => (episodeNumber ? { episodeNumber, ...input } : input);

  // Controls.
  if (/^(please )?(pause|hold on|wait)\b/i.test(text) || /\bpause (the )?(production|it|everything|rendering)\b/i.test(text)) return [{ name: "control", input: { action: "pause" } }];
  if (/^(please )?(resume|continue|unpause|carry on)\b/i.test(text)) return [{ name: "control", input: { action: "resume" } }];
  if (/^(please )?stop\b|\bstop (the )?(production|everything|the series|making)\b/i.test(text)) return [{ name: "control", input: { action: "stop" } }];
  if (/\b(next episode|another episode|keep going|make more|continue the (story|series)|episode \d+ next|start episode)\b/i.test(text) && !/\b(in|for) the next episode\b/i.test(text)) {
    return [{ name: "control", input: { action: "start_next_episode" } }];
  }

  // Generate a new image / video asset.
  const imageAsk = /\b(image|poster|picture|photo|thumbnail|portrait|illustration|artwork|cover art|still of|drawing)\b/i.test(text) && /\b(make|generate|create|draw|design|give me|render|need|want|show me|paint)\b/i.test(text);
  const videoAsk = /\b(video|clip|b-roll|broll|footage|animation)\b/i.test(text) && /\b(make|generate|create|render|give me|need|want|animate)\b/i.test(text) && !/\b(video model|this video|the video)\b/i.test(lower);
  if (imageAsk && !videoAsk) {
    const prompt = text.replace(/^(please\s+)?(can you\s+)?(make|generate|create|draw|design|give me|render|show me|paint)\s+(me\s+)?(an?\s+)?/i, "").replace(/\b(using|with|on)\s+(nano banana[a-z0-9 .]*|[a-z0-9.-]+ model)\b/gi, "").trim();
    const model = mentionedModel(text, "image");
    const input: Record<string, unknown> = { prompt: prompt || text };
    if (model) input.modelId = model.id;
    else if (ctx.modelId) input.modelId = ctx.modelId;
    if (ctx.assetIds?.length) input.referenceAssetIds = ctx.assetIds;
    if (/\bposter|cover\b/i.test(text)) {
      input.aspectRatio = "2:3";
      input.setAsCover = true;
    }
    const who = ctx.characters.find((c) => new RegExp(`\\b${escapeRe(c.name)}\\b`, "i").test(text));
    if (who && /\b(reference|sheet|portrait|look)\b/i.test(text)) input.attachToCharacterKey = who.key;
    return [{ name: "generate_image", input }];
  }
  if (videoAsk) {
    const prompt = text.replace(/^(please\s+)?(can you\s+)?(make|generate|create|render|give me|animate)\s+(me\s+)?(an?\s+)?/i, "").trim();
    const model = mentionedModel(text, "video");
    const input: Record<string, unknown> = { prompt: prompt || text, durationSec: Math.min(10, Math.max(3, seconds(text) ?? 5)) };
    if (model) input.modelId = model.id;
    else if (ctx.modelId) input.modelId = ctx.modelId;
    if (ctx.assetIds?.length) input.startFrameAssetId = ctx.assetIds[0];
    if (/\b(insert|add (it|this) to|put (it|this) in)\b/i.test(text)) input.insert = withEp(shot ? { afterShot: shot } : {});
    return [{ name: "generate_video", input }];
  }

  // Reshoot.
  if (/\b(regenerate|redo|re-do|reshoot|re-shoot|remake|re-render|reroll|re-roll|try again on|fix)\b/i.test(text) && shot !== undefined) {
    const prompt = /\b(?:with|so that|so|to show|showing|where|but)\s+(.+)$/i.exec(text)?.[1]?.trim();
    const model = mentionedModel(text);
    const input: Record<string, unknown> = withEp({ shotNumber: shot });
    if (prompt) input.videoPrompt = prompt;
    if (model) input.modelId = model.id;
    return [{ name: "regenerate_shot", input }];
  }

  // Add a scene.
  if (/\badd (a |another |one more )?(new )?scene\b|\binsert a scene\b|\bnew scene where\b/i.test(text)) {
    const description = /\bscene\s+(?:where|in which|with|about|of|that)?\s*(.+)$/i.exec(text)?.[1]?.trim() || text;
    const input: Record<string, unknown> = withEp({ description, targetSeconds: Math.min(60, Math.max(4, seconds(text) ?? 10)) });
    const after = /\bafter (?:shot|scene)\s*(\d+)/i.exec(text);
    if (after) input.afterShot = Number(after[1]);
    else if (/\b(at the (start|beginning)|to open|opening)\b/i.test(text)) input.afterShot = 0;
    return [{ name: "add_scene", input }];
  }

  // Voice.
  if (/\bvoice\b|\bnarrator\b.*\b(sound|deeper|higher|older|younger)\b/i.test(text)) {
    const who = ctx.characters.find((c) => new RegExp(`\\b(${escapeRe(c.name)}|${escapeRe(c.key)})\\b`, "i").test(text)) ?? (/\bnarrat/i.test(text) ? ctx.characters.find((c) => c.key === "narrator") : undefined) ?? ctx.characters[0];
    const desc = /\b(?:voice|sound)\s+(?:to be|be|more|like|sound)?\s*(.+)$/i.exec(text)?.[1]?.trim() || text;
    if (who) return [{ name: "change_voice", input: withEp({ characterKey: who.key, voiceDescription: desc }) }];
  }

  // Music.
  const music = musicIntent(text, episodeNumber);
  if (music) calls.push(music);

  // Style / series options.
  const style = /\b(make it|turn it into|switch to|change (the )?(style|look) to|in the style of|style:?|look like|as an?|style)\b/i.test(text) || STYLES.some((s) => s.keywords.some((k) => lower.includes(k))) ? matchStyle(text) : undefined;
  const opts: Record<string, unknown> = {};
  if (style && !MUSIC_WORDS.test(text.replace(/music video/gi, ""))) opts.styleId = style.id;
  if (/\b(infinite|endless|never[- ]ending|forever|24\/7|nonstop)\b/i.test(text)) opts.mode = "infinite";
  else if (/\b(make it a series|turn it into a series|tv series|as a series|series of)\b/i.test(text)) opts.mode = "series";
  const epLen = /\b(episodes?|each)\b[^.]*?\b(\d+(?:\.\d+)?)\s*(seconds?|secs?|minutes?|mins?)\b/i.exec(text) ?? /\b(\d+(?:\.\d+)?)[- ]?(seconds?|secs?|minutes?|mins?)[- ]?(long )?episodes?\b/i.exec(text);
  if (epLen) {
    const n = Number(epLen[2] && /^\d/.test(epLen[2]) ? epLen[2] : epLen[1]);
    const unit = (epLen[2] && /^\d/.test(epLen[2]) ? epLen[3] : epLen[2]) ?? "s";
    if (Number.isFinite(n)) opts.episodeSeconds = Math.round(/^m/i.test(unit) ? n * 60 : n);
  }
  const maxEps = /\b(\d+)\s+episodes\b/i.exec(text);
  if (maxEps) opts.maxEpisodes = Number(maxEps[1]);
  if (/\b(premium|highest quality|best quality)\b/i.test(text)) opts.qualityTier = "premium";
  else if (/\b(draft|cheap(er)?|fast(er)? and cheap)\b/i.test(text)) opts.qualityTier = "draft";
  if (Object.keys(opts).length) calls.push({ name: "set_series_options", input: opts });

  // Edits on the cut.
  const ops: Array<Record<string, unknown>> = [];
  const target = shot !== undefined ? { shotNumber: shot } : scene !== undefined ? { sceneNumber: scene } : undefined;
  const amount = seconds(text);
  if (/\b(shorter|trim|tighten|cut (it |this |that )?(down|shorter)|snappier|too long|speed up the pacing)\b/i.test(text) && !/\bepisodes?\b.*\b(shorter|longer)\b/i.test(text)) {
    // No target: tighten the whole episode (spread across every shot).
    ops.push({ type: "trim", ...(target ? { target } : {}), endSec: amount ?? (target?.shotNumber !== undefined ? 1 : 2) });
  } else if (/\b(longer|extend|linger|hold (it|the shot) longer|too short)\b/i.test(text) && target) {
    ops.push({ type: "trim", target, endSec: -(amount ?? 1) });
  }
  if (/\b(remove|delete|drop|cut out|get rid of)\b/i.test(text) && target && !MUSIC_WORDS.test(text)) ops.push({ type: "remove", target });
  if (/\b(move|swap)\b/i.test(text) && shot !== undefined) {
    const to = /\b(?:to|with|before|after)\s+(?:shot\s*|position\s*)?(\d+)/i.exec(text);
    if (to) ops.push({ type: "reorder", target: { shotNumber: shot }, toPosition: Number(to[1]) });
  }
  if (/\b(subtitles?|captions?)\b/i.test(text)) {
    if (/\b(burn|burned|burnt|on screen|bold)\b/i.test(text)) ops.push({ type: "caption_style", burnIn: !/\b(don'?t|no|not|remove|off)\b/i.test(text) });
    else ops.push({ type: "subtitles", enabled: !/\b(off|remove|hide|no|without|disable|turn off)\b/i.test(text) });
  }
  const grade = GRADE_WORDS.find(([re]) => re.test(text));
  if (grade && !MUSIC_WORDS.test(text) && !style) ops.push({ type: "color_grade", ...(target ? { target } : {}), grade: grade[1] });
  if (/\bslow[- ]?mo(tion)?\b/i.test(text) && target) ops.push({ type: "speed", target, speed: 0.5 });
  else if (/\b(speed (it |this )?up|faster)\b/i.test(text) && target && !MUSIC_WORDS.test(text)) ops.push({ type: "speed", target, speed: 1.5 });
  const title = /\btitle(?: card)?\s*(?:to|:|=|says|reading|should say)?\s*["“']([^"”']{1,80})["”']/i.exec(text);
  if (title) ops.push({ type: "title_card", text: title[1] });
  else if (/\b(remove|no|drop) (the )?title( card)?\b/i.test(text)) ops.push({ type: "title_card", text: "" });
  if (/\b(dissolve|crossfade|fade|wipe|whip pan)\b/i.test(text) && target) {
    const tr = /dissolve|crossfade/i.test(text) ? "dissolve" : /wipe/i.test(text) ? "wipeleft" : /whip/i.test(text) ? "whip" : "fade";
    ops.push({ type: "transition", target, transition: tr });
  }
  if (ops.length) calls.push({ name: "edit_episode", input: withEp({ ops }) });

  if (!calls.length) {
    const remaining = /\b(this episode|right now|current episode|remaining shots|rest of (this|the) episode)\b/i.test(text);
    calls.push({ name: "steer_story", input: { note: text, scope: remaining ? "remaining_shots" : "next_episode" } });
  }
  return calls;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
