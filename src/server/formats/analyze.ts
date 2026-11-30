import "server-only";
/**
 * Format analysis: turn everything we know about a reference (URL metadata, an uploaded
 * clip's frames / cuts / speech, the user's notes) into a FormatSpec. Claude does the
 * interpretation (with the contact sheet as vision input); without a key a deterministic
 * builder derives a useful spec from the measurements and metadata.
 */
import { assetLocalFile } from "@/server/assets";
import type { AssetRow } from "@/server/db/schema";
import { llmAvailable, generateStructured, type ImagePart } from "@/server/llm";
import { contactSheet, detectVideoDefects, probeFile, sampleFrames } from "@/server/media";
import {
  DEFAULT_FORMAT_SPEC,
  FORMAT_LIBRARY,
  formatSpecSchema,
  normalizeFormatSpec,
  type FormatSourceMeta,
  type FormatSpec,
} from "@/lib/director/format";
import type { ProbeResult } from "@/server/media";

export interface ClipAnalysis {
  probe: ProbeResult;
  stats: NonNullable<FormatSourceMeta["stats"]>;
  images: ImagePart[];
}

/** Probe + scene-cut statistics + frames / contact sheet of an uploaded reference clip. */
export async function analyzeClip(asset: AssetRow): Promise<ClipAnalysis> {
  const { path, cleanup } = await assetLocalFile(asset);
  try {
    const probe = await probeFile(path);
    const durationSec = (probe.durationMs ?? 0) / 1000;
    const stats: ClipAnalysis["stats"] = {};
    const images: ImagePart[] = [];
    if (probe.hasVideo) {
      const defects = await detectVideoDefects(path).catch(() => null);
      if (defects) {
        stats.sceneCuts = defects.sceneCuts;
        if (durationSec > 0) stats.avgShotSec = Math.round((durationSec / (defects.sceneCuts + 1)) * 10) / 10;
      }
      const sheet = await contactSheet([path], { framesPerClip: 8, width: 1536, labels: ["reference"] }).catch(() => null);
      if (sheet) images.push({ data: sheet, mediaType: "image/jpeg", label: "Contact sheet of the reference video (frames left to right in time):" });
      else {
        const frames = await sampleFrames(path, 4, 768).catch(() => []);
        frames.forEach((data, i) => images.push({ data, mediaType: "image/jpeg", label: `Reference frame ${i + 1}:` }));
      }
    }
    return { probe, stats, images };
  } finally {
    await cleanup().catch(() => undefined);
  }
}

/** Mock / failed speech-to-text placeholders are not real speech. */
export function usableTranscript(text: string | null | undefined): string | undefined {
  const t = text?.trim();
  if (!t || /^\[unintelligible/i.test(t)) return undefined;
  return t;
}

const SYSTEM = `You are a showrunner reverse-engineering a storytelling FORMAT from a reference video, so an AI studio can keep producing brand-new episodes in the same recipe ("make videos like this").
You are given whatever is available: platform metadata (title, channel, description, tags, duration), a contact sheet or thumbnail, a transcript, measured pacing (scene cuts, average shot length, words per minute) and the creator's notes.
Describe the REUSABLE RECIPE, never the specific story: structure with beat timing, narration (is there a narrator, point of view, tone, pace), dialogue style, visual language, shot-length statistics and shot-size mix, editing and caption style, music behaviour over the runtime, how it opens and ends, what stays constant from episode to episode, and what it must always / never do.
Rules:
- Ground every field in the evidence; where evidence is missing make the most plausible choice for this genre and platform (vertical 9:16 for TikTok / Shorts, 16:9 for long form).
- Measured numbers (shot length, wpm, duration) win over guesses.
- Beats cover 0-100% in order, 4-8 beats. Colors are named. Lists are short and concrete (3-6 items).
- The user's notes override the analysis when they conflict.
- Never copy specific characters, names, brands or copyrighted story elements from the reference into the recipe; abstract them into patterns ("a lone detective", not the detective's name).
Return only the JSON object for the schema.`;

export interface SpecInput {
  name?: string;
  meta: FormatSourceMeta;
  platform: string;
  clip?: ClipAnalysis | null;
  images: ImagePart[];
  transcript?: string;
  notes?: string;
}

function evidenceText(i: SpecInput): string {
  const m = i.meta;
  const parts = [
    `Platform: ${i.platform}`,
    m.title ? `Title: ${m.title}` : null,
    m.channel ? `Channel: ${m.channel}` : null,
    m.durationSec ? `Duration: ${Math.round(m.durationSec)} s` : null,
    m.tags?.length ? `Tags: ${m.tags.slice(0, 30).join(", ")}` : null,
    m.description ? `Description:\n${m.description.slice(0, 3000)}` : null,
    i.clip ? `Measured: ${i.clip.probe.width ?? "?"}x${i.clip.probe.height ?? "?"}, ${Math.round((i.clip.probe.durationMs ?? 0) / 1000)} s, ${i.clip.stats.sceneCuts ?? "?"} scene cuts, average shot ${i.clip.stats.avgShotSec ?? "?"} s, audio ${i.clip.probe.hasAudio ? "yes" : "no"}` : null,
    i.transcript ? `Transcript:\n${i.transcript.slice(0, 8000)}` : "Transcript: none (no speech detected or no audio available)",
    i.notes ? `Creator notes (priority):\n${i.notes}` : null,
    i.name ? `Name the format: ${i.name}` : null,
  ];
  return parts.filter(Boolean).join("\n");
}

/** Pick the starter format whose genre best matches the evidence (keyword scoring). */
function nearestLibrarySpec(text: string, narrated: boolean): FormatSpec {
  const t = text.toLowerCase();
  const hints: Array<[string, RegExp]> = [
    ["midnight-confession", /horror|scary|creepy|haunt|ghost|paranormal|nightmare|true story|confession/],
    ["cel-saga", /anime|manga|cel|shonen|isekai/],
    ["lost-chapters", /histor|ancient|empire|war\b|century|forgotten|medieval/],
    ["moonbeam-bedtime", /bedtime|lullaby|kids|children|fairy|sleep story/],
    ["beat-canvas", /music video|lyrics|official video|remix|lyric/],
    ["signal-lost", /sci-?fi|space|alien|robot|cyberpunk|future|starship/],
    ["one-more-step", /motivat|inspir|mindset|discipline|never give up|success/],
    ["audio-to-picture", /podcast|interview|episode \d|conversation/],
    ["plain-sight-explainer", /explain|why |how |science|facts|documentary|\?/],
    ["lantern-tales", /story|tale|narrat|short film|fable/],
  ];
  for (const [slug, re] of hints) if (re.test(t)) return FORMAT_LIBRARY.find((f) => f.slug === slug)!.spec;
  return narrated ? FORMAT_LIBRARY.find((f) => f.slug === "lantern-tales")!.spec : DEFAULT_FORMAT_SPEC;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Deterministic spec from metadata + measurements (used when Claude is unavailable or fails). */
export function heuristicSpec(i: SpecInput): FormatSpec {
  const words = i.transcript ? i.transcript.split(/\s+/).filter(Boolean) : [];
  const durationSec = i.meta.durationSec ?? (i.clip?.probe.durationMs ? i.clip.probe.durationMs / 1000 : undefined);
  const narrated = words.length >= 25;
  const text = [i.meta.title, i.meta.description, i.meta.tags?.join(" "), i.notes, i.transcript?.slice(0, 1500)].filter(Boolean).join(" ");
  const base = nearestLibrarySpec(text, narrated);
  const spec: FormatSpec = structuredClone(base);

  spec.name = i.name?.trim() || i.meta.title?.slice(0, 60) || base.name;
  const portrait = i.clip && (i.clip.probe.height ?? 0) > (i.clip.probe.width ?? 0);
  if (portrait || i.platform === "tiktok" || /#shorts|\/shorts\//i.test(`${i.meta.description ?? ""}`)) spec.aspectRatio = "9:16";
  else if (i.clip?.probe.width && i.clip.probe.height) spec.aspectRatio = "16:9";

  if (durationSec && durationSec >= 5) {
    spec.length = { typicalSec: Math.round(durationSec), minSec: Math.max(5, Math.round(durationSec * 0.7)), maxSec: Math.round(durationSec * 1.3) };
  }
  const avgShot = i.clip?.stats.avgShotSec;
  if (avgShot && avgShot > 0) {
    spec.visual.shotLengthAvgSec = avgShot;
    spec.visual.shotLengthVarianceSec = round1(Math.min(avgShot, avgShot * 0.4));
  }
  if (narrated) {
    const wpm = durationSec && durationSec > 5 ? Math.round((words.length / durationSec) * 60) : spec.narration.wpm;
    const lower = ` ${i.transcript!.toLowerCase()} `;
    const first = (lower.match(/ (i|my|me|i'm|i've) /g) ?? []).length;
    const second = (lower.match(/ (you|your|you're) /g) ?? []).length;
    spec.narration = { ...spec.narration, enabled: true, wpm: Math.min(240, Math.max(90, wpm)), pov: first > words.length * 0.02 ? "first" : second > words.length * 0.02 ? "second" : "third" };
    if (spec.dialogue.density === "heavy") spec.dialogue.density = "moderate";
  } else if (i.clip) {
    // A clip with no speech: no narration, picture + music carry it.
    spec.narration = { ...spec.narration, enabled: false, pov: "none" };
  }
  if (spec.aspectRatio === "9:16") spec.editing.captions = { ...spec.editing.captions, enabled: true };

  if (i.notes) spec.doList = [`Creator note: ${i.notes.slice(0, 300)}`, ...spec.doList].slice(0, 8);
  if (i.meta.title) spec.cadence.recurringElements = [...spec.cadence.recurringElements, `style of "${i.meta.title.slice(0, 80)}"`].slice(0, 6);
  return normalizeFormatSpec(spec);
}

export interface BuiltSpec {
  spec: FormatSpec;
  analyzer: "claude" | "heuristic";
  warnings: string[];
}

export async function buildFormatSpec(input: SpecInput, signal?: AbortSignal): Promise<BuiltSpec> {
  const warnings: string[] = [];
  if (llmAvailable()) {
    try {
      const spec = await generateStructured({
        system: SYSTEM,
        prompt: `Reference evidence:\n${evidenceText(input)}\n\nProduce the FormatSpec.`,
        schema: formatSpecSchema,
        images: input.images,
        effort: "high",
        maxTokens: 12_000,
        signal,
      });
      const normalized = normalizeFormatSpec(spec);
      if (input.name?.trim()) normalized.name = input.name.trim();
      return { spec: normalized, analyzer: "claude", warnings };
    } catch (err) {
      if (signal?.aborted) throw err;
      warnings.push(`Claude could not analyse the reference (${err instanceof Error ? err.message : String(err)}); used a heuristic spec`);
    }
  } else {
    warnings.push("Set ANTHROPIC_API_KEY for a Claude-written spec; this one was derived heuristically from the metadata and measurements");
  }
  return { spec: heuristicSpec(input), analyzer: "heuristic", warnings };
}
