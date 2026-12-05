import "server-only";
/**
 * Deterministic template planner used when Claude is not configured (and in tests):
 * prompt -> bible -> beats -> scenes -> shots, using the camera-motion presets. Output is
 * a valid StoryBible / EpisodeScript so the rest of the pipeline is identical.
 */
import { CAMERA_MOTIONS } from "@/lib/presets";
import { NARRATOR_KEY, beatAt, formatShotDurations, musicLevelAt, type FormatSpec } from "@/lib/director/format";
import type {
  EditReview,
  EpisodeScript,
  EpisodeSummary,
  ProductionFormat,
  ShotSpec,
  StoryBible,
  StoryMemory,
} from "@/lib/director/schema";

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function pick<T>(list: readonly T[], seed: number, offset = 0): T {
  return list[(seed + offset * 7919) % list.length]!;
}
function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "character"
  );
}

const STOP = new Set(["a", "an", "the", "of", "and", "or", "in", "on", "at", "to", "for", "with", "about", "who", "that", "is", "are", "into", "from", "by", "as", "her", "his", "their", "its", "make", "create", "movie", "film", "video", "story", "short"]);

const REQUEST_NOUNS = "film|movie|video|story|series|short|episode|documentary|trailer|ad|tale|clip|reel|cartoon|commercial|animation|anime|show|sitcom|drama|thriller|comedy";
const REQUEST_ADJECTIVES =
  "short|feature|feature-length|animated|anime|silent|music|little|quick|cinematic|funny|scary|dramatic|epic|new|original|live-action|dark|sci-fi|horror|romantic|documentary";
/**
 * The request around the story: "Make a short film about a robot who paints" -> "a robot who
 * paints", "Please write a documentary series about…", "I'd like a 30 second video about:\n…".
 * Every part is literal words plus required spaces, so it cannot backtrack badly.
 */
const REQUEST = new RegExp(
  String.raw`^\s*(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(?:i(?:'d|\s+would)\s+like\s+(?:you\s+to\s+|to\s+)?|i\s+(?:want|need)\s+(?:you\s+to\s+|to\s+)?)?` +
    String.raw`(?:(?:make|create|write|generate|produce|shoot|direct|tell|do|animate|draft)\s+)?(?:me\s+|us\s+)?(?:an?\s+|the\s+|some\s+)?` +
    String.raw`(?:\d+(?:[.,]\d+)?[-\s]?(?:seconds?|secs?|minutes?|mins?|episodes?|parts?)(?:[-\s]long)?\s+)?` +
    String.raw`(?:(?:${REQUEST_ADJECTIVES})\s+)*(?:(?:${REQUEST_NOUNS})s?\s+)?(?:${REQUEST_NOUNS})s?` +
    String.raw`\s*(?:about|of|where|in which|on|following|set in|for|showing|called)\s*:?\s+`,
  "i",
);

/** Words whose trailing period does not end a sentence ("Dr. Chen", "Mrs. Patel"). */
const ABBREVIATIONS = new Set(["mr", "mrs", "ms", "dr", "st", "jr", "sr", "prof", "vs", "etc", "mt", "ft", "capt", "gen", "lt", "sgt", "col", "rev", "hon", "inc", "ltd", "co", "no", "fig", "approx", "dept", "est"]);

/**
 * The first sentence. A period ends it only when a space follows and it is not part of an
 * abbreviation ("Dr.", "a.m.", "U.S.", "J."), and CJK full stops (。！？) always end it.
 */
function firstSentence(text: string): string {
  const s = text.trim();
  const ends = /[.!?…]+|[。！？]/g;
  let m: RegExpExecArray | null;
  while ((m = ends.exec(s))) {
    const end = m.index + m[0].length;
    if (/[。！？]/.test(m[0])) return s.slice(0, end);
    const rest = s.slice(end);
    if (rest && !/^\s/.test(rest)) continue; // "3.5", "U.S." before its last dot
    if (/^\s*\p{Ll}/u.test(rest)) continue; // the next word is lowercase, so the sentence goes on
    if (m[0] === ".") {
      const word = (s.slice(0, m.index).match(/(\S+)$/)?.[1] ?? "").replace(/^[("'“‘]+/, "");
      if (word.length === 1 && /\p{L}/u.test(word)) continue; // an initial: "J. Smith"
      if (word.includes(".") || ABBREVIATIONS.has(word.toLowerCase())) continue; // "a.m.", "Dr."
    }
    return s.slice(0, end);
  }
  return s;
}

/** The story part of the prompt: the request phrasing and a "the following story:" line removed. */
function storyText(prompt: string): string {
  const lines = prompt.replace(REQUEST, "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > 1 && lines[0]!.endsWith(":")) lines.shift();
  return lines[0] ?? "";
}

function storySentence(prompt: string): string {
  return firstSentence(storyText(prompt));
}

const ARTICLES = new Set(["a", "an", "the", "her", "his", "their", "its", "my", "our"]);
const PLACE_WORDS = new Set(["in", "on", "at", "of", "under", "beneath", "below", "above", "over", "beyond", "behind", "inside", "from", "into", "through", "across", "near", "between"]);
const SMALL_WORDS = new Set(["a", "an", "the", "of", "in", "on", "at", "to", "for", "and", "or", "but", "with", "by", "from", "into", "as"]);
const RELATIVE_WORDS = new Set(["who", "that", "which", "whose", "whom"]);

function headlineCase(words: string[]): string {
  return words
    .map((w, i) => {
      const lower = w.toLowerCase();
      if (i > 0 && SMALL_WORDS.has(lower)) return lower;
      return /[A-Z]/.test(w.slice(1)) ? w[0]!.toUpperCase() + w.slice(1) : w[0]!.toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(" ");
}

/** Words of a clause; keeps the dots of "U.S." and "Dr." and drops other punctuation. */
function titleWords(clause: string): string[] {
  return clause
    .replace(/[^\p{L}\p{N}\s'.-]/gu, " ")
    .split(/\s+/)
    .map((w) => {
      const bare = w.replace(/^\.+|\.+$/g, "");
      const keepDot = /\p{L}\.\p{L}/u.test(bare) || ABBREVIATIONS.has(bare.toLowerCase()) || /^\p{Lu}$/u.test(bare); // "U.S.", "Dr.", "J."
      return keepDot && w.endsWith(".") ? `${bare}.` : bare;
    })
    .filter(Boolean);
}

/**
 * A short title from the prompt without an LLM: the last noun phrase of the first clause
 * ("A night bus driver keeps picking up the same passenger" -> "The Same Passenger",
 * "A lighthouse keeper finds a door in the sea" -> "A Door in the Sea"), or the clause itself
 * when it is short. Scripts written without spaces (Chinese, Japanese) use the first clause.
 */
export function storyTitle(prompt: string): string {
  const sentence = storySentence(prompt);
  const clause = sentence.split(/[,;:!?。！？，、；：]|\s[-–—]\s/)[0] ?? "";
  const words = titleWords(clause);
  const isArticle = (w: string) => ARTICLES.has(w.toLowerCase());
  const contentWords = (ws: string[]) => ws.filter((w) => !isArticle(w) && !SMALL_WORDS.has(w.toLowerCase())).length;
  let start = -1;
  for (let i = words.length - 1; i > 0; i--) {
    if (isArticle(words[i]!)) {
      start = i;
      break;
    }
  }
  let phrase = start > 0 ? words.slice(start) : [];
  // "a door in the sea": keep the thing the place belongs to, when that stays short.
  if (start >= 2 && PLACE_WORDS.has(words[start - 1]!.toLowerCase())) {
    let owner = -1;
    for (let j = start - 2; j > 0; j--) {
      if (isArticle(words[j]!)) {
        owner = j;
        break;
      }
    }
    if (owner > 0) {
      const extended = words.slice(owner);
      const ownerPhrase = words.slice(owner, start - 1); // "the last bakery" of "the last bakery in a flooded city"
      if (extended.length <= 6) phrase = extended;
      else if (ownerPhrase.length <= 6 && contentWords(ownerPhrase) >= 2) phrase = ownerPhrase;
    }
  }
  // "the forgotten engineers who built the dam": a one-word object is weaker than the subject.
  if (phrase.length && contentWords(phrase) < 2) {
    const rel = words.findIndex((w, i) => i >= 2 && RELATIVE_WORDS.has(w.toLowerCase()));
    if (rel >= 2 && rel <= 6 && isArticle(words[0]!)) phrase = words.slice(0, rel);
  }
  if (phrase.length >= 2 && phrase.length <= 6) return headlineCase(phrase);
  if (words.length === 1 && words[0]!.length > 24) return words[0]!.slice(0, 24); // a clause with no spaces
  if (words.length >= 1 && words.length <= 6) return headlineCase(words);
  const keywords = titleWords(sentence || prompt).filter((w) => !STOP.has(w.toLowerCase()));
  return keywords.length ? headlineCase(keywords.slice(0, 5)) : "Untitled";
}

/** The prompt as one plain sentence, used as the offline logline. */
export function storyLogline(prompt: string): string {
  let s = storySentence(prompt).replace(/\s+/g, " ").replace(/\s*:$/, "");
  if (s.length > 220) {
    const cut = s.slice(0, 220);
    const space = cut.search(/\s\S*$/);
    // Back up to a word boundary only when one is near the end: scripts without spaces have none.
    s = `${space > 180 ? cut.slice(0, space) : cut}…`;
  }
  if (!s) return "An original story.";
  s = s[0]!.toUpperCase() + s.slice(1);
  return /[.!?…。！？]$/.test(s) ? s : `${s}.`;
}

const NAMES_F = ["Mira", "Ada", "Noor", "Elena", "June", "Sana", "Ines", "Kaia"];
const NAMES_M = ["Theo", "Kenji", "Omar", "Felix", "Rafe", "Dario", "Ivo", "Lucas"];
const HAIR = ["short black hair with a sharp fringe", "shoulder-length copper hair", "close-cropped silver hair", "long dark braids", "messy sandy-blond curls", "a sleek chestnut bob"];
const EYES = ["amber eyes", "grey-green eyes", "dark brown eyes", "pale blue eyes"];
const MARKS = ["a thin scar through the left eyebrow", "a dusting of freckles across the nose", "round brass-rimmed glasses", "a small silver nose ring", "a crooked confident smile"];
const WARDROBE = ["a weathered olive field jacket over a cream shirt, dark trousers, scuffed boots", "a long charcoal wool coat, red scarf, black gloves", "a faded denim jacket, white tee, canvas sneakers", "a burgundy knit sweater, corduroy trousers, leather satchel"];

function formatLook(format: ProductionFormat, style: string | null | undefined): StoryBible["visualStyle"] {
  if (format === "anime") {
    return {
      summary: style?.trim() || "Hand-drawn anime film look, clean cel shading, painterly backgrounds, expressive lighting",
      palette: ["sakura pink", "dusk violet", "sky cyan", "warm cream"],
      lighting: "soft rim light and glowing practicals",
      camera: "dynamic angles, push-ins on emotion, locked-off wides",
      filmStock: "2D cel animation, subtle paper grain",
      negative: "photoreal skin, 3D render look, text, watermark, extra fingers",
    };
  }
  return {
    summary: style?.trim() || "Cinematic live-action look, natural skin tones, shallow depth of field, gentle film grain, anamorphic feel",
    palette: ["teal shadow", "amber highlight", "deep navy", "warm skin tones", "muted olive"],
    lighting: "motivated practical light, soft key with gentle contrast",
    camera: "35mm and 50mm primes, slow dolly moves, eye-level framing",
    filmStock: "Kodak Vision3 500T, soft halation, fine grain",
    negative: "text, watermark, logos, extra limbs, distorted hands, cartoon look",
  };
}

export interface LinkedCast {
  name: string;
  description: string;
}

export function mockBible(input: {
  prompt: string;
  title?: string | null;
  format: ProductionFormat;
  mode: "one_shot" | "series" | "infinite";
  style?: string | null;
  language: string;
  linked: LinkedCast[];
  maxEpisodes?: number | null;
  /** Storytelling format to follow (look, narration, music, genre). */
  formatSpec?: FormatSpec | null;
}): StoryBible {
  const seed = hash(input.prompt);
  const title = input.title?.trim() || storyTitle(input.prompt).slice(0, 80);
  const logline = storyLogline(input.prompt);
  const used = new Set<string>();
  const characters: StoryBible["characters"] = input.linked.slice(0, 4).map((c, i) => {
    let key = slug(c.name);
    while (used.has(key)) key = `${key}-${i}`;
    used.add(key);
    return {
      key,
      name: c.name,
      role: i === 0 ? "protagonist" : "supporting",
      appearance: c.description || `${pick(HAIR, seed, i)}, ${pick(EYES, seed, i)}`,
      wardrobe: pick(WARDROBE, seed, i),
      personality: i === 0 ? "determined, curious, quietly funny" : "loyal, sceptical, brave when it counts",
      voice: { description: i === 0 ? "warm, clear, mid-pace" : "low, dry, measured" },
    };
  });
  const roles = ["protagonist", "ally"];
  while (characters.length < 2) {
    const i = characters.length;
    const female = (seed + i) % 2 === 0;
    const name = female ? pick(NAMES_F, seed, i) : pick(NAMES_M, seed, i);
    let key = slug(name);
    while (used.has(key)) key = `${key}-${i}`;
    used.add(key);
    characters.push({
      key,
      name,
      role: roles[i] ?? "supporting",
      appearance: `${female ? "a woman" : "a man"} in ${female ? "her" : "his"} early thirties, lean build, ${pick(HAIR, seed, i + 2)}, ${pick(EYES, seed, i + 1)}, ${pick(MARKS, seed, i)}`,
      wardrobe: pick(WARDROBE, seed, i + 1),
      personality: i === 0 ? "driven, observant, hides fear behind humour" : "steady, warm, keeps secrets",
      voice: { description: i === 0 ? "warm, clear, mid-pace, young adult" : "deep, calm, slightly raspy", gender: female ? "female" : "male" },
    });
  }
  const locations: StoryBible["locations"] = [
    {
      key: "main",
      name: "Main location",
      description: `The central setting of "${input.prompt.slice(0, 160)}": layered depth, practical lamps, textured walls and floor, lived-in set dressing`,
      timeOfDay: "golden hour",
    },
    {
      key: "threshold",
      name: "The threshold",
      description: "A quieter transitional space nearby — a doorway, rooftop or path at the edge of the world, open sky beyond",
      timeOfDay: "blue hour",
    },
  ];
  const endless = input.mode === "infinite";
  const fmt = input.formatSpec ?? null;
  if (fmt?.narration.enabled && !characters.some((c) => c.key === NARRATOR_KEY)) {
    characters.push({
      key: NARRATOR_KEY,
      name: "Narrator",
      role: "narrator",
      appearance: "unseen narrator (voice only, never on screen)",
      wardrobe: "n/a",
      personality: fmt.narration.tone,
      voice: { description: fmt.narration.voice },
    });
  }
  return {
    title,
    logline,
    genre: fmt?.genre ?? (input.format === "documentary" ? "documentary" : "drama"),
    tone: fmt?.narration.enabled ? fmt.narration.tone : "hopeful, intimate, with moments of wonder",
    themes: ["belonging", "courage", "change"],
    language: input.language,
    visualStyle: fmt
      ? {
          summary: input.style?.trim() || fmt.visual.look,
          palette: fmt.visual.palette,
          lighting: fmt.visual.lighting,
          camera: fmt.visual.cameraLanguage,
          filmStock: "",
          negative: `text, watermark, logos, extra limbs, distorted hands${fmt.dontList.length ? `, ${fmt.dontList.slice(0, 3).join(", ")}` : ""}`,
        }
      : formatLook(input.format, input.style),
    characters,
    locations,
    music: fmt
      ? { style: fmt.music.style, instrumentation: fmt.music.style, mood: `${fmt.music.intensity} intensity, ${fmt.genre}`, tempoBpm: fmt.music.intensity === "high" ? 120 : fmt.music.intensity === "medium" ? 96 : 76 }
      : { style: "modern cinematic", instrumentation: "felt piano, warm strings, soft synth pads", mood: "wistful building to hopeful", tempoBpm: 84 },
    seriesArc: {
      premise: fmt ? `${title}: ${fmt.loglinePattern}` : `${logline} Each chapter brings ${characters[0]!.name} closer to the truth.`,
      endless,
      plannedEpisodes: input.mode === "one_shot" ? 1 : (input.maxEpisodes ?? (endless ? undefined : 3)),
    },
    continuityRules: [
      ...characters.filter((c) => c.key !== NARRATOR_KEY).map((c) => `${c.name} always wears ${c.wardrobe}`),
      "Keep the protagonist on screen left in two-shots",
      "Golden-hour warmth in the main location, cool blue at the threshold",
    ],
  };
}

const MOTION_PREFS: Record<string, string[]> = {
  establishing: ["crane_up", "drone_flyover", "dolly_out", "pan_right", "dolly_in"],
  character: ["dolly_in", "push_in", "handheld", "orbit", "static"],
  dialogue: ["static", "push_in", "dolly_in"],
  reaction: ["push_in", "dolly_in", "static"],
  detail: ["static", "dolly_in", "rack_focus"],
};
function motion(kind: keyof typeof MOTION_PREFS, seed: number): string {
  const ids = new Set(CAMERA_MOTIONS.map((p) => p.id));
  const prefs = MOTION_PREFS[kind]!.filter((id) => ids.has(id) || id === "static");
  const list = prefs.length ? prefs : ["static"];
  return list[seed % list.length]!;
}

/** Split `total` seconds into n shot durations (0.5 s steps, 2-10 s each). */
function durations(total: number, n: number): number[] {
  const base = total / n;
  const out = Array.from({ length: n }, (_, i) => Math.min(10, Math.max(2, Math.round((base + (i % 2 ? -0.5 : 0.5)) * 2) / 2)));
  // Nudge the last shot so the sum lands on target.
  const diff = total - out.reduce((a, b) => a + b, 0);
  out[n - 1] = Math.min(10, Math.max(2, Math.round((out[n - 1]! + diff) * 2) / 2));
  return out;
}

type ShotSize = ShotSpec["shotSize"];

/** Spread the format's shot-size mix over n shots (smooth weighted round-robin, deterministic). */
function sizeSequence(fmt: FormatSpec, n: number): ShotSize[] {
  const mix = fmt.visual.shotTypes.filter((t) => t.pct > 0);
  if (!mix.length) return Array.from({ length: n }, () => "medium" as ShotSize);
  const total = mix.reduce((a, t) => a + t.pct, 0);
  const given = mix.map(() => 0);
  const out: ShotSize[] = [];
  for (let i = 0; i < n; i++) {
    let best = 0;
    let bestDeficit = -Infinity;
    mix.forEach((t, j) => {
      const deficit = (t.pct / total) * (i + 1) - given[j]!;
      if (deficit > bestDeficit) {
        bestDeficit = deficit;
        best = j;
      }
    });
    given[best]!++;
    out.push(mix[best]!.size);
  }
  return out;
}

/** Which of the four shot templates (establishing / two-shot / close / insert) fits a shot size. */
function patternForSize(size: ShotSize): number {
  if (size === "extreme_wide" || size === "wide" || size === "full" || size === "aerial") return 0;
  if (size === "close" || size === "medium_close" || size === "extreme_close") return 2;
  if (size === "insert") return 3;
  return 1;
}

const NARRATION_FILLER = ["the light shifts and nothing is quite as it was", "every small detail begins to matter", "somewhere ahead the answer is waiting", "and still the story moves on", "no one notices until it is too late"];

/** A narration line that fits `maxWords` (what the narrator can say within the shot at the format's pace). */
function narrationLine(hero: string, beat: { name: string; purpose: string } | null, maxWords: number, k: number): string {
  const lead = beat ? `${hero} ${beat.purpose.charAt(0).toLowerCase()}${beat.purpose.slice(1)}` : hero;
  const words = `${lead}, ${NARRATION_FILLER[k % NARRATION_FILLER.length]!}, ${NARRATION_FILLER[(k + 2) % NARRATION_FILLER.length]!}`.replace(/\.$/, "").split(/\s+/);
  return `${words.slice(0, Math.max(3, maxWords)).join(" ").replace(/[,;:]+$/, "")}.`;
}

export function mockScript(input: {
  bible: StoryBible;
  episodeIndex: number;
  targetSeconds: number;
  format: ProductionFormat;
  memory: StoryMemory;
  steering: string[];
  /** Storytelling format: shot pacing, shot-size mix, beats -> scenes, narration, transitions. */
  formatSpec?: FormatSpec | null;
}): EpisodeScript {
  const { bible, episodeIndex: ep } = input;
  const fmt = input.formatSpec ?? null;
  const seed = hash(`${bible.title}:${ep}`);
  const lens = fmt ? formatShotDurations(fmt, input.targetSeconds).slice(0, 80) : durations(input.targetSeconds, Math.min(40, Math.max(2, Math.round(input.targetSeconds / 5))));
  const nShots = lens.length;
  const nScenes = fmt ? Math.min(fmt.structure.beats.length || 1, nShots) : Math.min(6, Math.max(1, Math.ceil(input.targetSeconds / 30)), nShots);
  const cast = bible.characters.filter((c) => c.key !== NARRATOR_KEY);
  const [hero, ally] = [cast[0] ?? bible.characters[0]!, cast[1] ?? cast[0] ?? bible.characters[0]!];
  const sizes = fmt ? sizeSequence(fmt, nShots) : null;
  // Cumulative start of every shot (percent of the runtime) -> beat / scene.
  const startPct = lens.map((_, i) => (lens.slice(0, i).reduce((a, b) => a + b, 0) / Math.max(1, lens.reduce((a, b) => a + b, 0))) * 100);
  const sceneOfShot = (i: number): number => {
    if (!fmt) return -1;
    const beat = beatAt(fmt, startPct[i]!);
    const bi = beat ? fmt.structure.beats.indexOf(beat) : 0;
    return Math.min(nScenes - 1, Math.max(0, bi));
  };
  const note = input.steering.length ? input.steering.join(" ") : null;
  const anime = input.format === "anime";
  const scenes: EpisodeScript["scenes"] = Array.from({ length: nScenes }, (_, i) => {
    const loc = bible.locations[(i + ep) % bible.locations.length]!;
    const beat = fmt?.structure.beats[i];
    if (fmt && beat) {
      return {
        index: i,
        heading: `${i % 2 ? "EXT." : "INT."} ${loc.name.toUpperCase()} - ${beat.name.toUpperCase()}`,
        locationKey: loc.key,
        summary: `${beat.name}: ${beat.purpose}`,
        mood: beat.purpose,
        musicCue: `${fmt.music.style}, intensity ${musicLevelAt(fmt, (beat.startPct + beat.endPct) / 2).toFixed(1)}`,
      };
    }
    return {
      index: i,
      heading: `${i % 2 ? "EXT." : "INT."} ${loc.name.toUpperCase()} - ${(loc.timeOfDay ?? "day").toUpperCase()}`,
      locationKey: loc.key,
      summary: i === 0 ? `${hero.name} arrives and senses something has changed.` : `${hero.name} and ${ally.name} face what comes next.`,
      mood: i === nScenes - 1 ? "rising, hopeful" : "curious, tense",
      musicCue: i === 0 ? "sparse piano motif" : "strings swell under the reveal",
    };
  });
  const perScene = Math.ceil(nShots / nScenes);
  const shots: ShotSpec[] = [];
  const sceneFirst = new Map<number, number>();
  for (let i = 0; i < nShots; i++) {
    const sceneIndex = fmt ? sceneOfShot(i) : Math.min(nScenes - 1, Math.floor(i / perScene));
    if (!sceneFirst.has(sceneIndex)) sceneFirst.set(sceneIndex, i);
    const scene = scenes[sceneIndex]!;
    const posInScene = fmt ? i - sceneFirst.get(sceneIndex)! : i - sceneIndex * perScene;
    const size = sizes?.[i];
    const pattern = size ? patternForSize(size) : posInScene % 4;
    const shotKey = `s${sceneIndex + 1}-${String(posInScene + 1).padStart(2, "0")}`;
    const common = {
      key: shotKey,
      sceneIndex,
      durationSec: lens[i]!,
      locationKey: scene.locationKey,
      negativePrompt: undefined,
      ambience: sceneIndex % 2 ? "wind and distant city hum" : "quiet room tone, soft hum of lamps",
      transitionIn: (i === 0 ? "fade_from_black" : posInScene === 0 ? (fmt ? (fmt.editing.transitions.find((t) => t !== "cut") ?? "cut") : "dissolve") : "cut") as ShotSpec["transitionIn"],
    };
    const steerAction = note && i === 1 ? ` Following the producer's note: ${note}.` : "";
    if (pattern === 0) {
      shots.push({
        ...common,
        shotSize: size ?? "wide",
        angle: "eye_level",
        cameraMotionId: motion("establishing", seed + i),
        lens: "24mm",
        characters: [hero.key],
        action: `Establishing: ${hero.name} stands small in the frame, taking in the place.${steerAction}`,
        keyframePrompt: `Wide view of the location; ${hero.name} stands at the left third of the frame, facing right, looking across the space`,
        videoPrompt: `${hero.name} slowly walks forward across the space, looking around; the camera moves to reveal the depth of the location`,
        dialogue: [],
        sfx: ["footsteps on the floor"],
        continuity: { fromPreviousShot: false },
        needs: anime ? ["establishing", "anime"] : ["establishing", "photoreal"],
      });
    } else if (pattern === 1) {
      shots.push({
        ...common,
        shotSize: size ?? "medium",
        angle: "eye_level",
        cameraMotionId: motion("character", seed + i),
        lens: "35mm",
        characters: [hero.key, ally.key].filter((v, j, a) => a.indexOf(v) === j),
        action: `${ally.name} joins ${hero.name}; they face each other.${steerAction}`,
        keyframePrompt: `Medium two-shot: ${hero.name} on the left facing right, ${ally.name} on the right facing left, both standing, a little apart`,
        videoPrompt: `${hero.name} keeps walking a step and stops as ${ally.name} turns toward ${hero.name}; subtle push in`,
        dialogue: [{ characterKey: ally.key, line: ep === 0 ? "You came back. I wasn't sure you would." : "We're not done here yet.", delivery: "quiet, relieved" }],
        sfx: ["fabric rustle"],
        continuity: { fromPreviousShot: i === 1 && nShots >= 3 },
        needs: anime ? ["dialogue", "character", "anime"] : ["dialogue", "character"],
      });
    } else if (pattern === 2) {
      shots.push({
        ...common,
        shotSize: size ?? "close",
        angle: "eye_level",
        cameraMotionId: motion("dialogue", seed + i),
        lens: "85mm",
        characters: [hero.key],
        action: `${hero.name} answers, resolve showing.`,
        keyframePrompt: `Close-up of ${hero.name}, face lit by warm side light, looking screen-right toward someone off camera`,
        videoPrompt: `${hero.name} speaks softly, a small determined nod, eyes steady; very slow push in`,
        dialogue: [{ characterKey: hero.key, line: ep === 0 ? "I had to. Whatever this is, it started with me." : "Then let's finish it.", delivery: "steady, determined" }],
        sfx: [],
        continuity: { fromPreviousShot: false },
        needs: anime ? ["dialogue", "character", "anime"] : ["dialogue", "character"],
      });
    } else {
      shots.push({
        ...common,
        shotSize: size ?? "insert",
        angle: "high",
        cameraMotionId: motion("detail", seed + i),
        lens: "50mm macro",
        characters: [],
        action: "A telling detail: an object that hints at what comes next.",
        keyframePrompt: "Insert shot of a small glowing object resting on a worn surface, shallow depth of field",
        videoPrompt: "The glow pulses gently as dust drifts through the light; slow dolly in",
        dialogue: [],
        sfx: ["soft electrical hum"],
        continuity: { fromPreviousShot: false },
        needs: anime ? ["vfx", "anime"] : ["vfx", "product"],
      });
    }
  }
  if (fmt) {
    const narrated = fmt.narration.enabled && bible.characters.some((c) => c.key === NARRATOR_KEY);
    shots.forEach((shot, i) => {
      let lines = shot.dialogue;
      if (fmt.dialogue.density === "none") lines = [];
      else if (fmt.dialogue.density === "sparse" && i % 3 !== 2) lines = [];
      if (narrated) {
        const beat = beatAt(fmt, startPct[i]!);
        const maxWords = Math.min(45, Math.floor((fmt.narration.wpm / 60) * Math.max(0, shot.durationSec - 0.5)));
        if (maxWords >= 3) lines = [{ characterKey: NARRATOR_KEY, line: narrationLine(hero.name, beat, maxWords, i + ep), delivery: fmt.narration.tone }, ...lines.slice(0, 1)];
      }
      shot.dialogue = lines;
    });
  }
  const prevHook = input.memory.episodes.at(-1)?.endHook;
  return {
    episodeIndex: ep,
    title: ep === 0 ? bible.title : `${bible.title}: Part ${ep + 1}`,
    synopsis: `${prevHook ? `After ${prevHook.toLowerCase().replace(/\.$/, "")}, ` : ""}${hero.name} and ${ally.name} move closer to the truth.${note ? ` ${note}` : ""}`,
    scenes,
    shots,
    endHook: fmt ? `${fmt.hooks.endHook} (${hero.name} realizes the journey has only begun.)` : `${hero.name} realizes the journey has only begun.`,
    titleCard: ep === 0 ? bible.title : `Part ${ep + 1}`,
  };
}

export function mockReview(): EditReview {
  return { overall: 8, pacing: "Even pacing; every shot earns its length.", continuityProblems: [], changes: [], approved: true };
}

export function mockSummary(script: EpisodeScript, bible: StoryBible): EpisodeSummary {
  return {
    summary: script.synopsis,
    endHook: script.endHook,
    openThreads: [`What ${bible.characters[0]?.name ?? "the hero"} discovered in "${script.title}"`],
    newFacts: script.scenes.map((s) => s.summary).slice(0, 3),
    characterStates: bible.characters.map((c) => ({ characterKey: c.key, state: `${c.name} is resolved but uncertain after "${script.title}"` })),
  };
}
