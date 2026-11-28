import "server-only";
/**
 * Offline audio for the mock provider:
 *  - speech: formant-shaped voiced bursts synthesized in JS at ~14 chars/s with exact
 *    word timings (what a real TTS returns as alignment data)
 *  - music: a chord-pad + arpeggio + pulse loop from FFmpeg `aevalsrc`, mood/key/tempo
 *    derived from the prompt, looped to any duration
 *  - sound effects / ambience: shaped `anoisesrc` / `sine` graphs chosen by keywords
 */
import fs from "node:fs/promises";
import { runFfmpeg } from "@/server/media";
import { Rng, clamp, hashString, mentions } from "./util";

export interface WordTiming {
  text: string;
  startMs: number;
  endMs: number;
}

const SPEECH_RATE_CHARS_PER_SEC = 14;
const SPEECH_SAMPLE_RATE = 24_000;

/** Approximate word timings for `text` at ~14 chars/s (also used by the mock STT). */
export function planWordTimings(text: string, offsetMs = 0): { words: WordTiming[]; durationMs: number } {
  const tokens = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const words: WordTiming[] = [];
  let t = offsetMs + 120; // breath before the first word
  for (const token of tokens) {
    const letters = token.replace(/[^\p{L}\p{N}]/gu, "").length || 1;
    const dur = Math.max(140, ((letters + 1) / SPEECH_RATE_CHARS_PER_SEC) * 1000);
    words.push({ text: token, startMs: Math.round(t), endMs: Math.round(t + dur) });
    t += dur;
    if (/[.!?…]["')\]]*$/.test(token)) t += 380;
    else if (/[,;:—–]["')\]]*$/.test(token)) t += 180;
    else t += 45;
  }
  return { words, durationMs: Math.round(t + 250) };
}

function writeWav(samples: Float32Array, sampleRate: number, channels: 1 | 2): Buffer {
  const frames = samples.length / channels;
  const buf = Buffer.alloc(44 + frames * channels * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + frames * channels * 2, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(frames * channels * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    buf.writeInt16LE(Math.round(clamp(samples[i]!, -1, 1) * 32767), 44 + i * 2);
  }
  return buf;
}

// Rough vowel formants (F1, F2 in Hz).
const VOWELS: Array<[number, number]> = [
  [730, 1090], // a
  [530, 1840], // e
  [270, 2290], // i
  [570, 840], // o
  [300, 870], // u
  [660, 1720], // ae
  [490, 1350], // schwa
];

export interface SpeechOptions {
  voiceId?: string;
  seed: number;
  outPath: string;
  signal?: AbortSignal;
}

/**
 * Synthesize "speech" for `text` and encode it to MP3 at `outPath`. Returns the duration
 * and per-word timings (ms) aligned to the audio.
 */
export async function synthesizeSpeech(text: string, opts: SpeechOptions): Promise<{ durationSec: number; words: WordTiming[] }> {
  const clean = text.replace(/\s+/g, " ").trim() || "…";
  const { words, durationMs } = planWordTimings(clean);
  const voiceHash = hashString(opts.voiceId ?? "mock-voice");
  const voice = opts.voiceId?.toLowerCase() ?? "";
  // Voice pitch: explicit hints first, otherwise derived from the voice id.
  const f0Base = /female|woman|girl|soprano|alto|she/.test(voice)
    ? 190 + (voiceHash % 40)
    : /male|man|boy|bass|baritone|he/.test(voice)
      ? 100 + (voiceHash % 30)
      : 105 + (voiceHash % 120);
  const sr = SPEECH_SAMPLE_RATE;
  const total = Math.ceil((durationMs / 1000) * sr);
  const out = new Float32Array(total);
  const rng = new Rng(opts.seed ^ voiceHash);

  const sentenceEnds = new Set<number>();
  words.forEach((w, i) => {
    if (/[.!?…]["')\]]*$/.test(w.text) || i === words.length - 1) sentenceEnds.add(i);
  });

  let phase = 0;
  let sentenceStart = 0;
  for (let wi = 0; wi < words.length; wi++) {
    const w = words[wi]!;
    const isQuestion = /\?["')\]]*$/.test(w.text);
    const s0 = Math.floor((w.startMs / 1000) * sr);
    const s1 = Math.min(total, Math.floor((w.endMs / 1000) * sr));
    const len = Math.max(1, s1 - s0);
    const letters = w.text.replace(/[^\p{L}]/gu, "").toLowerCase() || "a";
    const syllables = Math.max(1, Math.round(letters.length / 3));
    // Declination across the sentence; questions rise at the end.
    const posInSentence = (wi - sentenceStart) / Math.max(1, words.length - sentenceStart);
    const contour = isQuestion ? 1.18 : 1.08 - 0.16 * posInSentence;
    const wordPitch = f0Base * contour * (1 + rng.range(-0.07, 0.07));
    for (let s = 0; s < len; s++) {
      const i = s0 + s;
      if (i >= total) break;
      const local = s / len; // 0..1 inside the word
      const syl = Math.min(syllables - 1, Math.floor(local * syllables));
      const sylPos = local * syllables - syl;
      const vowel = VOWELS[(letters.charCodeAt(syl % letters.length) + syl) % VOWELS.length]!;
      // Raised-cosine syllable envelope with a quick attack.
      const env = Math.pow(Math.sin(Math.PI * Math.min(1, sylPos * 1.15)), 0.7) * (0.85 + 0.15 * Math.sin(Math.PI * local));
      const t = i / sr;
      const f0 = wordPitch * (1 + 0.012 * Math.sin(2 * Math.PI * 5.2 * t)) * (1 - 0.05 * local);
      phase += f0 / sr;
      if (phase > 1e6) phase -= 1e6;
      let v = 0;
      for (let h = 1; h <= 9; h++) {
        const fh = h * f0;
        const g = Math.exp(-((fh - vowel[0]) ** 2) / (2 * 140 ** 2)) + 0.7 * Math.exp(-((fh - vowel[1]) ** 2) / (2 * 220 ** 2)) + 0.12;
        v += (g / h) * Math.sin(2 * Math.PI * h * phase);
      }
      // Consonant-like noise at syllable onsets.
      const onset = sylPos < 0.12 ? (1 - sylPos / 0.12) * 0.35 * (rng.next() * 2 - 1) : 0;
      out[i] = (v * 0.32 + onset * 0.5) * env;
    }
    if (sentenceEnds.has(wi)) sentenceStart = wi + 1;
  }

  const wavPath = `${opts.outPath}.wav`;
  await fs.writeFile(wavPath, writeWav(out, sr, 1));
  try {
    await runFfmpeg(
      ["-i", wavPath, "-af", "highpass=f=70,lowpass=f=7000,acompressor=threshold=-18dB:ratio=3,volume=1.4", "-ar", "24000", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "64k", opts.outPath],
      { signal: opts.signal },
    );
  } finally {
    await fs.rm(wavPath, { force: true });
  }
  return { durationSec: durationMs / 1000, words };
}

// ---------------------------------------------------------------------------
// Music
// ---------------------------------------------------------------------------

const semis = (root: number, n: number) => root * Math.pow(2, n / 12);

interface MusicPlan {
  bpm: number;
  minor: boolean;
  drums: boolean;
  arp: boolean;
  root: number;
  /** Triads (Hz) of the progression. */
  chords: Array<[number, number, number]>;
}

export function planMusic(prompt: string, seed: number): MusicPlan {
  const rng = new Rng(seed);
  const p = prompt.toLowerCase();
  const bpmMatch = /(\d{2,3})\s*bpm/.exec(p);
  const minor = mentions(p, ["sad", "melanchol", "dark", "minor", "tense", "horror", "suspense", "noir", "mysterious", "epic", "dramatic", "trailer", "somber", "ominous", "thriller"]);
  const chill = mentions(p, ["calm", "ambient", "lofi", "lo-fi", "chill", "relax", "soft", "meditat", "sleep", "piano", "gentle", "drone"]);
  const upbeat = mentions(p, ["upbeat", "happy", "energetic", "dance", "pop", "edm", "fast", "party", "workout", "electro", "synthwave"]);
  const epic = mentions(p, ["epic", "cinematic", "orchestral", "trailer", "battle", "heroic"]);
  const bpm = clamp(bpmMatch ? Number(bpmMatch[1]) : chill ? 76 : upbeat ? 122 : epic ? 92 : rng.int(88, 108), 50, 180);
  const root = semis(110, rng.int(-2, 7)); // around A2..E3
  // Major: I-V-vi-IV ; minor: i-VI-III-VII.
  const prog = minor
    ? [
        [0, 3, 7],
        [-4, 0, 3],
        [3, 7, 10],
        [-2, 2, 5],
      ]
    : [
        [0, 4, 7],
        [7, 11, 14],
        [9, 12, 16],
        [5, 9, 12],
      ];
  const chords = prog.map((c) => c.map((n) => semis(root, n)) as [number, number, number]);
  return { bpm, minor, drums: !chill, arp: !chill || rng.chance(0.5), root, chords };
}

function nestedIf(indexVar: string, values: number[]): string {
  let expr = values[values.length - 1]!.toFixed(3);
  for (let i = values.length - 2; i >= 0; i--) expr = `if(eq(${indexVar},${i}),${values[i]!.toFixed(3)},${expr})`;
  return expr;
}

/** aevalsrc expression for one channel of the music loop. */
function musicExpr(plan: MusicPlan, detune: number): string {
  const beat = 60 / plan.bpm;
  const bar = beat * 4;
  const chordLen = bar * 2;
  const r = (k: 0 | 1 | 2) => nestedIf("ld(0)", plan.chords.map((c) => c[k] * detune));
  const parts = [
    `st(0,mod(floor(t/${chordLen.toFixed(4)}),4))`,
    `st(1,${r(0)})`,
    `st(2,${r(1)})`,
    `st(3,${r(2)})`,
    // Pad swell per chord (zero at boundaries => click-free frequency changes).
    `st(4,pow(sin(PI*mod(t,${chordLen.toFixed(4)})/${chordLen.toFixed(4)}),0.5))`,
    `st(5,ld(4)*(0.12*sin(2*PI*ld(1)*t)+0.09*sin(2*PI*ld(2)*t)+0.08*sin(2*PI*ld(3)*t)+0.05*sin(2*PI*ld(1)*2*t+0.7)+0.1*sin(PI*ld(1)*t)))`,
  ];
  let mix = "ld(5)";
  if (plan.arp) {
    const step = beat / 2;
    parts.push(
      `st(6,mod(floor(t/${step.toFixed(4)}),4))`,
      `st(7,if(eq(ld(6),0),ld(1),if(eq(ld(6),1),ld(2),if(eq(ld(6),2),ld(3),ld(2)))))`,
      `st(8,0.07*sin(2*PI*ld(7)*4*t)*exp(-mod(t,${step.toFixed(4)})*9))`,
    );
    mix += "+ld(8)";
  }
  if (plan.drums) {
    parts.push(`st(9,mod(t,${beat.toFixed(4)}))`);
    mix += `+0.32*sin(2*PI*(48+70*exp(-ld(9)*30))*ld(9))*exp(-ld(9)*11)`;
  }
  return `${parts.join(";")};${mix}`;
}

export async function renderMusic(prompt: string, durationSec: number, seed: number, outPath: string, signal?: AbortSignal): Promise<void> {
  const plan = planMusic(prompt, seed);
  const beat = 60 / plan.bpm;
  const cycle = beat * 4 * 2 * 4; // 4 chords x 2 bars
  const sr = 44_100;
  const cycleSamples = Math.round(cycle * sr);
  const d = Math.max(1, durationSec);
  const fadeOut = Math.min(3, d / 4);
  const filter = [
    `aloop=loop=-1:size=${cycleSamples}`,
    `atrim=0:${d.toFixed(3)}`,
    "asetpts=N/SR/TB",
    "lowpass=f=3200",
    "aecho=0.8:0.55:60|140:0.22|0.16",
    `afade=t=in:d=${Math.min(1.5, d / 4).toFixed(3)}`,
    `afade=t=out:st=${(d - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`,
    "volume=1.6",
    "alimiter=limit=0.9",
  ].join(",");
  await runFfmpeg(
    [
      "-f",
      "lavfi",
      "-i",
      `aevalsrc=exprs='${musicExpr(plan, 1)}|${musicExpr(plan, 1.003)}':s=${sr}:d=${cycle.toFixed(4)}`,
      "-af",
      filter,
      "-t",
      d.toFixed(3),
      "-c:a",
      "libmp3lame",
      "-b:a",
      "160k",
      outPath,
    ],
    { signal, durationMs: d * 1000 },
  );
}

// ---------------------------------------------------------------------------
// Sound effects & ambience
// ---------------------------------------------------------------------------

type SfxRecipe = { inputs: string[]; graph: string };

/** lavfi inputs + filter graph (ending in [out]) for a keyword-matched effect. */
function sfxRecipe(prompt: string, d: number, seed: number): SfxRecipe {
  const rng = new Rng(seed);
  const p = prompt.toLowerCase();
  const D = d.toFixed(3);
  // Small frames keep per-frame `volume` envelopes smooth (no zipper noise).
  const noise = (color: string, amp = 0.5) => `anoisesrc=d=${D}:c=${color}:r=44100:a=${amp}:seed=${seed % 100000}:nb_samples=256`;
  const sine = (freq: number) => `sine=f=${freq}:d=${D}:r=44100:samples_per_frame=256`;
  if (mentions(p, ["explosion", "boom", "blast", "impact", "thud", "crash", "punch", "hit", "slam", "thunder", "gunshot", "shot"])) {
    return {
      inputs: [noise("brown", 0.9), sine(rng.int(42, 60))],
      graph: `[0:a]lowpass=f=${rng.int(700, 1400)},volume='exp(-t*${rng.range(2.5, 4.5).toFixed(2)})':eval=frame[n];[1:a]volume='0.9*exp(-t*6)':eval=frame[s];[n][s]amix=inputs=2:normalize=0,aecho=0.6:0.4:90:0.3[out]`,
    };
  }
  if (mentions(p, ["whoosh", "swish", "swoosh", "woosh", "fly by", "flyby", "pass by", "transition"])) {
    const peak = (d * rng.range(0.4, 0.6)).toFixed(3);
    return {
      inputs: [noise("pink", 0.8)],
      graph: `[0:a]bandpass=f=${rng.int(700, 1800)}:width_type=o:w=1.6,volume='exp(-pow((t-${peak})/${(d / 5).toFixed(3)},2))*1.6':eval=frame[out]`,
    };
  }
  if (mentions(p, ["rain", "storm", "shower", "drizzle", "waterfall", "stream", "river", "fountain"])) {
    return { inputs: [noise("pink", 0.45), noise("white", 0.08)], graph: `[0:a]highpass=f=500,lowpass=f=9000[a];[1:a]highpass=f=3000[b];[a][b]amix=inputs=2:normalize=0[out]` };
  }
  if (mentions(p, ["wind", "breeze", "air", "storm", "howl"])) {
    return { inputs: [noise("brown", 0.7)], graph: `[0:a]lowpass=f=900,tremolo=f=${rng.range(0.15, 0.4).toFixed(2)}:d=0.7,volume=1.4[out]` };
  }
  if (mentions(p, ["ocean", "wave", "surf", "sea", "beach"])) {
    return { inputs: [noise("pink", 0.6)], graph: `[0:a]lowpass=f=2200,volume='0.25+0.75*pow(sin(PI*t/${rng.range(3.5, 6).toFixed(2)}),2)':eval=frame[out]` };
  }
  if (mentions(p, ["footstep", "steps", "walking", "walk", "running", "knock", "tap", "click", "clock", "tick"])) {
    const period = mentions(p, ["running"]) ? 0.32 : mentions(p, ["clock", "tick"]) ? 1 : 0.55;
    return {
      inputs: [noise("brown", 0.9)],
      graph: `[0:a]lowpass=f=${mentions(p, ["click", "tick", "tap"]) ? 6000 : 1600},volume='exp(-mod(t,${period})*28)':eval=frame,highpass=f=80[out]`,
    };
  }
  if (mentions(p, ["beep", "alarm", "notification", "ding", "chime", "bell", "ping", "ring", "phone"])) {
    const f1 = rng.int(660, 1320);
    return {
      inputs: [sine(f1), sine(Math.round(f1 * 1.5))],
      graph: `[0:a][1:a]amix=inputs=2:normalize=0,volume='0.5*exp(-mod(t,0.8)*5)':eval=frame,aecho=0.7:0.5:120:0.25[out]`,
    };
  }
  if (mentions(p, ["engine", "motor", "car", "truck", "hum", "machine", "drone", "spaceship", "rumble"])) {
    const f1 = rng.int(38, 70);
    return {
      inputs: [`aevalsrc=exprs='0.25*sin(2*PI*${f1}*t)+0.15*sin(2*PI*${f1 * 2}*t+0.4)+0.08*sin(2*PI*${f1 * 3}*t)':s=44100:d=${D}`, noise("brown", 0.35)],
      graph: `[0:a][1:a]amix=inputs=2:normalize=0,lowpass=f=1200,tremolo=f=${rng.range(5, 11).toFixed(1)}:d=0.25[out]`,
    };
  }
  if (mentions(p, ["fire", "crackl", "campfire", "sizzle", "static"])) {
    return { inputs: [noise("white", 0.25), noise("brown", 0.5)], graph: `[0:a]highpass=f=2000,volume='0.4+0.6*gt(random(0),0.9)':eval=frame[a];[1:a]lowpass=f=400[b];[a][b]amix=inputs=2:normalize=0[out]` };
  }
  if (mentions(p, ["crowd", "applause", "cheer", "people", "chatter", "cafe", "restaurant", "market"])) {
    return { inputs: [noise("pink", 0.5)], graph: `[0:a]bandpass=f=1000:width_type=o:w=2,tremolo=f=6:d=0.4,tremolo=f=0.7:d=0.3[out]` };
  }
  // Generic: shaped pink noise.
  return { inputs: [noise("pink", 0.5)], graph: `[0:a]lowpass=f=${rng.int(1500, 5000)},highpass=f=${rng.int(60, 200)}[out]` };
}

export async function renderSfx(prompt: string, durationSec: number, seed: number, outPath: string, signal?: AbortSignal): Promise<void> {
  const d = clamp(durationSec, 0.5, 120);
  const recipe = sfxRecipe(prompt, d, seed);
  const fade = Math.min(0.25, d / 6);
  const args: string[] = [];
  for (const input of recipe.inputs) args.push("-f", "lavfi", "-i", input);
  args.push(
    "-filter_complex",
    `${recipe.graph};[out]afade=t=in:d=${fade.toFixed(3)},afade=t=out:st=${(d - fade).toFixed(3)}:d=${fade.toFixed(3)},alimiter=limit=0.9,aformat=channel_layouts=stereo[final]`,
    "-map",
    "[final]",
    "-t",
    d.toFixed(3),
    "-c:a",
    "libmp3lame",
    "-b:a",
    "160k",
    outPath,
  );
  await runFfmpeg(args, { signal, durationMs: d * 1000 });
}

/**
 * Ambience bed for videos (`params.audio`) and video-to-audio: a low drone chord with a
 * noise layer matched to the prompt. Encoded as AAC (m4a) for muxing into MP4.
 */
export async function renderAmbience(prompt: string, durationSec: number, seed: number, outPath: string, signal?: AbortSignal): Promise<void> {
  const d = Math.max(0.5, durationSec);
  const plan = planMusic(`${prompt} ambient`, seed);
  const [a, b, c] = plan.chords[0]!;
  const recipe = sfxRecipe(prompt, d, seed);
  const args: string[] = [];
  for (const input of recipe.inputs) args.push("-f", "lavfi", "-i", input);
  const droneIdx = recipe.inputs.length;
  args.push("-f", "lavfi", "-i", `aevalsrc=exprs='0.07*sin(2*PI*${(a / 2).toFixed(2)}*t)+0.05*sin(2*PI*${(b / 2).toFixed(2)}*t)+0.04*sin(2*PI*${(c / 2).toFixed(2)}*t)':s=44100:d=${d.toFixed(3)}`);
  const fade = Math.min(0.6, d / 5);
  args.push(
    "-filter_complex",
    `${recipe.graph};[out]volume=0.45[fx];[${droneIdx}:a]tremolo=f=0.2:d=0.4[dr];[fx][dr]amix=inputs=2:normalize=0,afade=t=in:d=${fade.toFixed(3)},afade=t=out:st=${(d - fade).toFixed(3)}:d=${fade.toFixed(3)},alimiter=limit=0.8,aformat=sample_rates=48000:channel_layouts=stereo[final]`,
    "-map",
    "[final]",
    "-t",
    d.toFixed(3),
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    outPath,
  );
  await runFfmpeg(args, { signal, durationMs: d * 1000 });
}
