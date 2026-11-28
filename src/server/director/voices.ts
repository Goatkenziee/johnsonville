import "server-only";
/**
 * Voice casting: map a bible character's voice description to a TTS voice id. Linked
 * characters and `settings.voiceOverrides` win (handled by the caller); this picks from
 * the provider's premade voices by description keywords, never reusing a voice inside
 * one production while alternatives remain. Offline (mock provider) gets stable mock ids.
 */
import type { ProviderId } from "@/lib/types/generation";

export interface VoiceInfo {
  id: string;
  name: string;
  gender: "female" | "male" | "neutral";
  /** Descriptive keywords: age, accent, timbre, delivery. */
  tags: string[];
}

/** ElevenLabs premade library voices (stable public ids). */
const ELEVENLABS_VOICES: VoiceInfo[] = [
  { id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel", gender: "female", tags: ["young", "american", "calm", "narration", "warm"] },
  { id: "EXAVITQu4vr4xnSDxMaL", name: "Sarah", gender: "female", tags: ["young", "american", "soft", "gentle", "reassuring"] },
  { id: "AZnzlk1XvdvUeBnXmlld", name: "Domi", gender: "female", tags: ["young", "american", "strong", "confident", "bold"] },
  { id: "MF3mGyEYCl7XYWbV9V6O", name: "Elli", gender: "female", tags: ["young", "american", "emotional", "bright", "girl"] },
  { id: "XB0fDUnXU5powFXDhCwa", name: "Charlotte", gender: "female", tags: ["middle", "swedish", "european", "seductive", "smooth", "mysterious"] },
  { id: "pFZP5JQG7iQjIQuC4Bku", name: "Lily", gender: "female", tags: ["middle", "british", "warm", "raspy", "narration"] },
  { id: "XrExE9yKIg1WjnnlVkGX", name: "Matilda", gender: "female", tags: ["middle", "american", "warm", "friendly", "upbeat"] },
  { id: "Xb7hH8MSUJpSbSDYk0k2", name: "Alice", gender: "female", tags: ["middle", "british", "confident", "clear", "news"] },
  { id: "cgSgspJ2msm6clMCkdW9", name: "Jessica", gender: "female", tags: ["young", "american", "expressive", "playful", "bright"] },
  { id: "FGY2WhTYpPnrIDTdsKH5", name: "Laura", gender: "female", tags: ["young", "american", "upbeat", "quirky", "energetic"] },
  { id: "pNInz6obpgDQGcFmaJgB", name: "Adam", gender: "male", tags: ["middle", "american", "deep", "narration", "authoritative"] },
  { id: "ErXwobaYiN019PkySvjV", name: "Antoni", gender: "male", tags: ["young", "american", "well-rounded", "calm", "warm"] },
  { id: "TxGEqnHWrfWFTfGW9XjX", name: "Josh", gender: "male", tags: ["young", "american", "deep", "serious"] },
  { id: "VR6AewLTigWG4xSOukaG", name: "Arnold", gender: "male", tags: ["middle", "american", "crisp", "gruff", "tough"] },
  { id: "yoZ06aMxZJJ28mfd3POQ", name: "Sam", gender: "male", tags: ["young", "american", "raspy", "rough"] },
  { id: "JBFqnCBsd6RMkjVDRZzb", name: "George", gender: "male", tags: ["middle", "british", "warm", "storyteller", "gentle"] },
  { id: "onwK4e9ZLuTAKqWW03F9", name: "Daniel", gender: "male", tags: ["middle", "british", "deep", "authoritative", "news"] },
  { id: "nPczCjzI2devNBz1zQrb", name: "Brian", gender: "male", tags: ["middle", "american", "deep", "resonant", "narration"] },
  { id: "N2lVS1w4EtoT3dr4eOWO", name: "Callum", gender: "male", tags: ["middle", "american", "intense", "hoarse", "villain", "menacing"] },
  { id: "iP95p4xoKVk53GoZ742B", name: "Chris", gender: "male", tags: ["middle", "american", "casual", "natural", "friendly"] },
  { id: "TX3LPaxmHKxFdv7VOQHJ", name: "Liam", gender: "male", tags: ["young", "american", "articulate", "energetic"] },
  { id: "cjVigY5qzO86Huf0OWal", name: "Eric", gender: "male", tags: ["middle", "american", "friendly", "smooth"] },
  { id: "pqHfZKP75CvOlQylNhV4", name: "Bill", gender: "male", tags: ["old", "elderly", "american", "trustworthy", "wise", "grandfather"] },
  { id: "SAz9YHcvj6GT2YYXdXww", name: "River", gender: "neutral", tags: ["young", "american", "neutral", "calm", "androgynous", "robot", "ai"] },
];

const MOCK_VOICES: VoiceInfo[] = [
  { id: "mock-voice-f1", name: "Mock Alto", gender: "female", tags: ["warm", "calm", "middle"] },
  { id: "mock-voice-f2", name: "Mock Soprano", gender: "female", tags: ["young", "bright", "energetic"] },
  { id: "mock-voice-f3", name: "Mock Mezzo", gender: "female", tags: ["old", "wise", "raspy"] },
  { id: "mock-voice-m1", name: "Mock Baritone", gender: "male", tags: ["deep", "middle", "authoritative"] },
  { id: "mock-voice-m2", name: "Mock Tenor", gender: "male", tags: ["young", "bright", "friendly"] },
  { id: "mock-voice-m3", name: "Mock Bass", gender: "male", tags: ["old", "gruff", "menacing"] },
  { id: "mock-voice-n1", name: "Mock Neutral", gender: "neutral", tags: ["neutral", "calm", "robot"] },
];

export function voiceLibrary(provider: ProviderId | string): VoiceInfo[] {
  return provider === "mock" ? MOCK_VOICES : ELEVENLABS_VOICES;
}

const SYNONYMS: Record<string, string> = {
  elderly: "old",
  aged: "old",
  teen: "young",
  teenage: "young",
  youthful: "young",
  child: "young",
  kid: "young",
  english: "british",
  uk: "british",
  us: "american",
  gravelly: "raspy",
  husky: "raspy",
  low: "deep",
  booming: "deep",
  soothing: "calm",
  quiet: "soft",
  whispery: "soft",
  cheerful: "upbeat",
  bubbly: "upbeat",
  sinister: "menacing",
  villainous: "villain",
  narrator: "narration",
};

function keywords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z-]+/)) {
    if (!raw) continue;
    out.add(SYNONYMS[raw] ?? raw);
  }
  return out;
}

/** Pick the best-matching voice; `used` voice ids are avoided while alternatives exist. */
export function pickVoice(
  description: string,
  gender: "female" | "male" | "neutral" | undefined,
  provider: ProviderId | string,
  used: Set<string> = new Set(),
): VoiceInfo {
  const lib = voiceLibrary(provider);
  const words = keywords(description);
  const inferredGender =
    gender ??
    (["woman", "female", "girl", "she", "her", "mother", "queen"].some((w) => words.has(w))
      ? "female"
      : ["man", "male", "boy", "he", "his", "father", "king"].some((w) => words.has(w))
        ? "male"
        : undefined);
  let best = lib[0]!;
  let bestScore = -Infinity;
  for (const v of lib) {
    let score = 0;
    if (inferredGender) score += v.gender === inferredGender ? 6 : v.gender === "neutral" ? 1 : -6;
    for (const t of v.tags) if (words.has(t)) score += 2;
    if (used.has(v.id)) score -= 5;
    if (score > bestScore) {
      best = v;
      bestScore = score;
    }
  }
  return best;
}
