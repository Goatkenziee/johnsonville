import "server-only";
/**
 * Output extraction from provider result JSON (fal result bodies; also reused for the
 * Higgsfield `payload` / status body, which uses the same `video` / `images[]` / `audio`
 * shapes). Returns ProviderOutputs in a stable order: media first, then text / json.
 */
import type { TaskKind } from "@/lib/types/generation";
import type { ProviderOutput } from "../types";

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);

function fileOutput(kind: ProviderOutput["kind"], f: unknown): ProviderOutput | null {
  if (typeof f === "string" && /^(https?:|data:)/.test(f)) return { kind, url: f };
  if (!isObj(f)) return null;
  const url = str(f.url);
  if (!url) return null;
  const out: ProviderOutput = { kind, url };
  const mime = str(f.content_type);
  if (mime) out.mime = mime;
  const width = num(f.width);
  const height = num(f.height);
  const duration = num(f.duration);
  if (width) out.width = width;
  if (height) out.height = height;
  if (duration) out.durationSec = duration;
  return out;
}

function files(kind: ProviderOutput["kind"], v: unknown): ProviderOutput[] {
  const list = Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
  return list.map((f) => fileOutput(kind, f)).filter((o): o is ProviderOutput => o !== null);
}

export interface WordTiming {
  text: string;
  startMs: number;
  endMs: number;
  speakerId?: string;
}

/** Group character-level alignment (ElevenLabs `alignment`) into words. */
export function wordsFromCharacters(chars: string[], starts: number[], ends: number[]): WordTiming[] {
  const words: WordTiming[] = [];
  let cur: { text: string; start: number; end: number } | null = null;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] ?? "";
    if (/\s/.test(ch)) {
      if (cur) words.push({ text: cur.text, startMs: Math.round(cur.start * 1000), endMs: Math.round(cur.end * 1000) });
      cur = null;
      continue;
    }
    if (!cur) cur = { text: ch, start: starts[i] ?? 0, end: ends[i] ?? starts[i] ?? 0 };
    else {
      cur.text += ch;
      cur.end = ends[i] ?? cur.end;
    }
  }
  if (cur) words.push({ text: cur.text, startMs: Math.round(cur.start * 1000), endMs: Math.round(cur.end * 1000) });
  return words;
}

/** Word timings from the shapes TTS / STT endpoints return (seconds → ms). */
export function parseWordTimings(v: unknown): WordTiming[] {
  if (Array.isArray(v)) {
    const words: WordTiming[] = [];
    for (const w of v) {
      if (!isObj(w)) continue;
      if (w.type !== undefined && w.type !== "word") continue;
      const text = str(w.text) ?? str(w.word);
      const start = num(w.start) ?? num(w.start_time);
      const end = num(w.end) ?? num(w.end_time);
      if (!text || start === undefined) continue;
      const word: WordTiming = { text, startMs: Math.round(start * 1000), endMs: Math.round((end ?? start) * 1000) };
      const speaker = str(w.speaker_id);
      if (speaker) word.speakerId = speaker;
      words.push(word);
    }
    // An array of alignment chunks (one per request chunk) → flatten.
    if (!words.length && v.every(isObj)) return v.flatMap((chunk) => parseWordTimings(chunk));
    return words;
  }
  if (isObj(v)) {
    const chars = v.characters;
    const starts = v.character_start_times_seconds;
    const ends = v.character_end_times_seconds;
    if (Array.isArray(chars) && Array.isArray(starts)) {
      return wordsFromCharacters(chars.map(String), starts.map(Number), Array.isArray(ends) ? ends.map(Number) : starts.map(Number));
    }
    if (Array.isArray(v.words)) return parseWordTimings(v.words);
  }
  return [];
}

/**
 * Turn a result body into outputs. `kind` steers ambiguous shapes (e.g. a speech-to-text
 * result is text + word json; TTS audio + word json).
 */
export function extractOutputs(result: unknown, kind: TaskKind): ProviderOutput[] {
  if (!isObj(result)) return [];
  const outputs: ProviderOutput[] = [
    ...files("video", result.video),
    ...files("video", result.videos),
    ...files("image", result.images),
    ...files("image", result.image),
    ...files("audio", result.audio),
    ...files("audio", result.audios),
    ...files("audio", result.audio_file),
  ];
  if (kind === "speech-to-text") {
    const text = str(result.text);
    const words = parseWordTimings(result.words);
    if (text !== undefined) outputs.push({ kind: "text", text, mime: "text/plain" });
    outputs.push({ kind: "json", json: { text: text ?? "", words, language: str(result.language_code) ?? null } });
    return outputs;
  }
  if (kind === "text-to-speech") {
    const words = parseWordTimings(result.timestamps ?? result.alignment ?? result.normalized_alignment);
    if (words.length) outputs.push({ kind: "json", json: { words, durationMs: words.at(-1)?.endMs ?? null } });
  }
  return outputs;
}
