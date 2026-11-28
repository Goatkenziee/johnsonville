import "server-only";
/**
 * Deterministic template planner used when Claude is not configured (and in tests):
 * prompt -> bible -> beats -> scenes -> shots, using the camera-motion presets. Output is
 * a valid StoryBible / EpisodeScript so the rest of the pipeline is identical.
 */
import { CAMERA_MOTIONS } from "@/lib/presets";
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
function titleCase(text: string): string {
  return text.replace(/\w\S*/g, (w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase());
}

const STOP = new Set(["a", "an", "the", "of", "and", "or", "in", "on", "at", "to", "for", "with", "about", "who", "that", "is", "are", "into", "from", "by", "as", "her", "his", "their", "its", "make", "create", "movie", "film", "video", "story", "short"]);

function keyPhrase(prompt: string, words = 5): string {
  const tokens = prompt
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP.has(t.toLowerCase()));
  return tokens.slice(0, words).join(" ") || "Untitled";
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
}): StoryBible {
  const seed = hash(input.prompt);
  const phrase = keyPhrase(input.prompt);
  const title = input.title?.trim() || titleCase(phrase).slice(0, 80);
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
      name: `${titleCase(keyPhrase(input.prompt, 3))} — the heart of it`,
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
  return {
    title,
    logline: `${characters[0]!.name} is pulled into ${phrase.toLowerCase()} and must decide what it is worth.`,
    genre: input.format === "documentary" ? "documentary" : "drama",
    tone: "hopeful, intimate, with moments of wonder",
    themes: ["belonging", "courage", "change"],
    language: input.language,
    visualStyle: formatLook(input.format, input.style),
    characters,
    locations,
    music: { style: "modern cinematic", instrumentation: "felt piano, warm strings, soft synth pads", mood: "wistful building to hopeful", tempoBpm: 84 },
    seriesArc: {
      premise: `${title}: each chapter brings ${characters[0]!.name} closer to the truth behind ${phrase.toLowerCase()}.`,
      endless,
      plannedEpisodes: input.mode === "one_shot" ? 1 : (input.maxEpisodes ?? (endless ? undefined : 3)),
    },
    continuityRules: [
      ...characters.map((c) => `${c.name} always wears ${c.wardrobe}`),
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

export function mockScript(input: {
  bible: StoryBible;
  episodeIndex: number;
  targetSeconds: number;
  format: ProductionFormat;
  memory: StoryMemory;
  steering: string[];
}): EpisodeScript {
  const { bible, episodeIndex: ep } = input;
  const seed = hash(`${bible.title}:${ep}`);
  const nShots = Math.min(40, Math.max(2, Math.round(input.targetSeconds / 5)));
  const nScenes = Math.min(6, Math.max(1, Math.ceil(input.targetSeconds / 30)), nShots);
  const lens = durations(input.targetSeconds, nShots);
  const [hero, ally] = [bible.characters[0]!, bible.characters[1] ?? bible.characters[0]!];
  const note = input.steering.length ? input.steering.join(" ") : null;
  const anime = input.format === "anime";
  const scenes: EpisodeScript["scenes"] = Array.from({ length: nScenes }, (_, i) => {
    const loc = bible.locations[(i + ep) % bible.locations.length]!;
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
  for (let i = 0; i < nShots; i++) {
    const sceneIndex = Math.min(nScenes - 1, Math.floor(i / perScene));
    const scene = scenes[sceneIndex]!;
    const posInScene = i - sceneIndex * perScene;
    const pattern = posInScene % 4;
    const shotKey = `s${sceneIndex + 1}-${String(posInScene + 1).padStart(2, "0")}`;
    const common = {
      key: shotKey,
      sceneIndex,
      durationSec: lens[i]!,
      locationKey: scene.locationKey,
      negativePrompt: undefined,
      ambience: sceneIndex % 2 ? "wind and distant city hum" : "quiet room tone, soft hum of lamps",
      transitionIn: (i === 0 ? "fade_from_black" : posInScene === 0 ? "dissolve" : "cut") as ShotSpec["transitionIn"],
    };
    const steerAction = note && i === 1 ? ` Following the producer's note: ${note}.` : "";
    if (pattern === 0) {
      shots.push({
        ...common,
        shotSize: "wide",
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
        shotSize: "medium",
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
        shotSize: "close",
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
        shotSize: "insert",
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
  const prevHook = input.memory.episodes.at(-1)?.endHook;
  return {
    episodeIndex: ep,
    title: ep === 0 ? bible.title : `${bible.title}: Part ${ep + 1}`,
    synopsis: `${prevHook ? `After ${prevHook.toLowerCase().replace(/\.$/, "")}, ` : ""}${hero.name} and ${ally.name} move closer to the truth.${note ? ` ${note}` : ""}`,
    scenes,
    shots,
    endHook: `${hero.name} realizes the journey has only begun.`,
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
