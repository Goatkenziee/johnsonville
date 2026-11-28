import "server-only";
/**
 * Voice catalog helpers for the Director's casting step: list the account's ElevenLabs
 * voices (or a built-in list of ElevenLabs default voices when no key is configured /
 * offline) and pick the best match for a free-text description ("gravelly old man, Irish").
 */
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { env } from "@/server/env";

export interface VoiceInfo {
  id: string;
  name: string;
  description: string;
  gender?: "male" | "female" | "neutral";
  age?: "young" | "middle_aged" | "old";
  accent?: string;
  /** e.g. narration, conversational, news, characters */
  useCase?: string;
  previewUrl?: string;
  labels: Record<string, string>;
}

const v = (id: string, name: string, gender: VoiceInfo["gender"], age: VoiceInfo["age"], accent: string, description: string, useCase: string): VoiceInfo => ({
  id,
  name,
  description,
  gender,
  age,
  accent,
  useCase,
  labels: { gender: gender ?? "", age: age ?? "", accent, use_case: useCase, description },
});

/** ElevenLabs default (premade) voices — used offline and as the fallback list. */
export const MOCK_VOICES: VoiceInfo[] = [
  v("21m00Tcm4TlvDq8ikWAM", "Rachel", "female", "young", "american", "calm, clear", "narration"),
  v("EXAVITQu4vr4xnSDxMaL", "Sarah", "female", "young", "american", "soft, warm", "news"),
  v("XrExE9yKIg1WjnnlVkGX", "Matilda", "female", "young", "american", "warm, friendly", "narration"),
  v("MF3mGyEYCl7XYWbV9V6O", "Elli", "female", "young", "american", "emotional, expressive", "characters"),
  v("Xb7hH8MSUJpSbSDYk0k2", "Alice", "female", "middle_aged", "british", "confident, crisp", "news"),
  v("pFZP5JQG7iQjIQuC4Bku", "Lily", "female", "middle_aged", "british", "raspy, warm", "narration"),
  v("XB0fDUnXU5powFXDhCwa", "Charlotte", "female", "middle_aged", "swedish", "sultry, smooth", "characters"),
  v("oWAxZDx7w5VEj9dCyTzz", "Grace", "female", "young", "american-southern", "gentle, southern", "audiobook"),
  v("jBpfuIE2acCO8z3wKNLl", "Gigi", "female", "young", "american", "childlike, playful, animated", "characters"),
  v("piTKgcLEGmPE4e6mEKli", "Nicole", "female", "young", "american", "whispery, intimate", "asmr"),
  v("z9fAnlkpzviPz146aGWa", "Glinda", "female", "middle_aged", "american", "theatrical, witchy", "characters"),
  v("ThT5KcBeYPX3keUQqHPh", "Dorothy", "female", "young", "british", "pleasant, storybook", "children's stories"),
  v("29vD33N1CtxCmqQRPOHJ", "Drew", "male", "middle_aged", "american", "well-rounded, steady", "news"),
  v("pNInz6obpgDQGcFmaJgB", "Adam", "male", "middle_aged", "american", "deep, authoritative", "narration"),
  v("nPczCjzI2devNBz1zQrb", "Brian", "male", "middle_aged", "american", "deep, resonant", "narration"),
  v("JBFqnCBsd6RMkjVDRZzb", "George", "male", "middle_aged", "british", "raspy, warm storyteller", "narration"),
  v("onwK4e9ZLuTAKqWW03F9", "Daniel", "male", "middle_aged", "british", "deep, presenter", "news"),
  v("N2lVS1w4EtoT3dr4eOWO", "Callum", "male", "middle_aged", "transatlantic", "intense, gravelly", "characters"),
  v("IKne3meq5aSn9XLyUdCD", "Charlie", "male", "middle_aged", "australian", "casual, natural", "conversational"),
  v("2EiwWnXFnvU5JabPnv8n", "Clyde", "male", "middle_aged", "american", "gruff, war veteran", "characters"),
  v("ErXwobaYiN019PkySvjV", "Antoni", "male", "young", "american", "well-rounded, friendly", "narration"),
  v("TxGEqnHWrfWFTfGW9XjX", "Josh", "male", "young", "american", "deep, young", "narration"),
  v("TX3LPaxmHKxFdv7VOQHJ", "Liam", "male", "young", "american", "articulate, energetic", "narration"),
  v("SOYHLrjzK2X1ezoPC6cr", "Harry", "male", "young", "american", "anxious, nervous", "characters"),
  v("yoZ06aMxZJJ28mfd3POQ", "Sam", "male", "young", "american", "raspy, gritty", "narration"),
  v("CYw3kZ02Hs0563khs1Fj", "Dave", "male", "young", "british-essex", "conversational, cheeky", "characters"),
  v("zcAOhNBS3c14rBihAFp1", "Giovanni", "male", "young", "italian", "foreign, charming", "audiobook"),
  v("D38z5RcWu1voky8WS1ja", "Fin", "male", "old", "irish", "sailor, weathered", "characters"),
  v("flq6f7yk4E4fJM5XTYuZ", "Michael", "male", "old", "american", "orotund, wise", "audiobook"),
  v("pqHfZKP75CvOlQylNhV4", "Bill", "male", "old", "american", "trustworthy, grandfatherly", "narration"),
  v("ZQe5CZNOzWyzPSCn5a3c", "James", "male", "old", "australian", "calm, measured", "news"),
];

function elevenKey(credentials?: Record<string, string> | null): string | undefined {
  return credentials?.apiKey?.trim() || credentials?.key?.trim() || env.ELEVENLABS_API_KEY || undefined;
}

const cache = new Map<string, { at: number; voices: VoiceInfo[] }>();
const CACHE_MS = 10 * 60_000;

function normalizeGender(g: string | undefined): VoiceInfo["gender"] {
  const s = (g ?? "").toLowerCase();
  if (s.startsWith("f") || s === "woman") return "female";
  if (s.startsWith("m") || s === "man") return "male";
  return s ? "neutral" : undefined;
}

function normalizeAge(a: string | undefined): VoiceInfo["age"] {
  const s = (a ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  if (s.includes("old") || s.includes("senior") || s.includes("elder")) return "old";
  if (s.includes("middle")) return "middle_aged";
  if (s.includes("young") || s.includes("child") || s.includes("teen")) return "young";
  return undefined;
}

/**
 * The account's voices (own + library voices added to it). Falls back to MOCK_VOICES when
 * no key is configured or the API is unreachable, so casting always works.
 */
export async function listVoices(credentials?: Record<string, string> | null): Promise<VoiceInfo[]> {
  const key = elevenKey(credentials);
  if (!key || env.MOCK_MODE === "always") return MOCK_VOICES;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.voices;
  try {
    const client = new ElevenLabsClient({ apiKey: key, timeoutInSeconds: 20, maxRetries: 1 });
    const res = await client.voices.getAll({});
    const voices: VoiceInfo[] = res.voices.map((voice) => {
      const labels = voice.labels ?? {};
      return {
        id: voice.voiceId,
        name: voice.name ?? voice.voiceId,
        description: [voice.description, labels.description, labels.descriptive].filter(Boolean).join(", "),
        gender: normalizeGender(labels.gender),
        age: normalizeAge(labels.age),
        accent: labels.accent,
        useCase: labels.use_case ?? labels.usecase,
        previewUrl: voice.previewUrl,
        labels,
      };
    });
    const list = voices.length ? voices : MOCK_VOICES;
    cache.set(key, { at: Date.now(), voices: list });
    return list;
  } catch (err) {
    console.warn("[elevenlabs] listing voices failed; using default voices", err instanceof Error ? err.message : err);
    return MOCK_VOICES;
  }
}

const WORDS = (s: string) => s.toLowerCase().split(/[^a-z0-9']+/).filter((w) => w.length > 2);

function wantedGender(d: string): VoiceInfo["gender"] | undefined {
  if (/\b(woman|female|girl|lady|mother|mom|grandmother|queen|princess|she|her|sister|daughter|wife|aunt)\b/.test(d)) return "female";
  if (/\b(man|male|boy|guy|father|dad|grandfather|king|prince|he|his|brother|son|husband|uncle)\b/.test(d)) return "male";
  return undefined;
}

function wantedAge(d: string): VoiceInfo["age"] | undefined {
  if (/\b(old|elderly|aged|grandfather|grandmother|ancient|senior|veteran|wise)\b/.test(d)) return "old";
  if (/\b(middle[- ]aged|mature|forties|fifties|40s|50s)\b/.test(d)) return "middle_aged";
  if (/\b(young|teen|teenage|child|kid|boy|girl|youthful|twenties|20s)\b/.test(d)) return "young";
  return undefined;
}

/** Score one voice against a description (higher is better). */
export function scoreVoice(description: string, voice: VoiceInfo): number {
  const d = description.toLowerCase();
  let score = 0;
  const g = wantedGender(d);
  if (g && voice.gender) score += voice.gender === g ? 6 : -8;
  const a = wantedAge(d);
  if (a && voice.age) score += voice.age === a ? 3 : voice.age === "middle_aged" || a === "middle_aged" ? -1 : -3;
  const accent = voice.accent?.toLowerCase();
  if (accent) {
    for (const part of accent.split(/[^a-z]+/).filter(Boolean)) if (d.includes(part)) score += 4;
  }
  if (/\bnarrat/.test(d) && voice.useCase?.includes("narration")) score += 2;
  const hay = new Set(WORDS(`${voice.description} ${voice.useCase ?? ""} ${Object.values(voice.labels).join(" ")}`));
  for (const w of new Set(WORDS(d))) if (hay.has(w)) score += 1.5;
  if (d.includes(voice.name.toLowerCase())) score += 10;
  return score;
}

/**
 * Pick the best voice for a description. `exclude` (ids already cast) keeps characters
 * distinct when an equally good alternative exists. Deterministic for a given input.
 */
export function pickVoice(description: string, voices: VoiceInfo[], opts: { exclude?: string[] } = {}): VoiceInfo {
  const pool = voices.length ? voices : MOCK_VOICES;
  const excluded = new Set(opts.exclude ?? []);
  const ranked = pool
    .map((voice, index) => ({ voice, index, score: scoreVoice(description, voice) - (excluded.has(voice.id) ? 5 : 0) }))
    .sort((x, y) => y.score - x.score || x.index - y.index);
  return ranked[0]!.voice;
}
