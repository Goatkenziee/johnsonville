import "server-only";
/**
 * Provider adapter: ElevenLabs direct API via @elevenlabs/elevenlabs-js. All four tasks are
 * synchronous, so submit() returns `completed`:
 *  - TTS with character alignment → audio + `{ words: [{text,startMs,endMs}] }` json
 *  - sound effects, music (compose), speech-to-text (Scribe, word timestamps)
 */
import { ElevenLabsClient, ElevenLabsError } from "@elevenlabs/elevenlabs-js";
import path from "node:path";
import { env } from "@/server/env";
import { registerProvider } from "../registry";
import { ProviderError, type ProviderAdapter, type ProviderContext, type ProviderOutput, type ProviderRequest, type SubmitResult } from "../types";
import { wordsFromCharacters, type WordTiming } from "../fal/outputs";
import { clamp, clampInt, first, need } from "../fal/request";
import { listVoices, MOCK_VOICES, pickVoice } from "./voices";

export { listVoices, pickVoice, scoreVoice, MOCK_VOICES, type VoiceInfo } from "./voices";

const DEFAULT_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";

export function elevenLabsKey(credentials: Record<string, string>): string {
  const key = credentials.apiKey?.trim() || credentials.key?.trim();
  if (!key) throw new ProviderError("ElevenLabs credentials are missing the API key", false, 401);
  return key;
}

function client(credentials: Record<string, string>): ElevenLabsClient {
  return new ElevenLabsClient({ apiKey: elevenLabsKey(credentials), timeoutInSeconds: 300, maxRetries: 2 });
}

/** SDK errors → ProviderError (retryable on 429 / 5xx / network). */
export function toProviderError(err: unknown, context: string): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof ElevenLabsError) {
    const status = err.statusCode;
    const body = err.body as { detail?: { message?: string; status?: string } | string } | undefined;
    const detail = typeof body?.detail === "string" ? body.detail : (body?.detail?.message ?? err.message);
    return new ProviderError(`ElevenLabs ${context} failed (${status ?? "error"}): ${detail}`.slice(0, 800), status === undefined || status === 429 || status >= 500, status);
  }
  const msg = err instanceof Error ? err.message : String(err);
  return new ProviderError(`ElevenLabs ${context} failed: ${msg}`, true);
}

async function streamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(stream).arrayBuffer());
}

const looksLikeVoiceId = (s: string) => /^[A-Za-z0-9]{20}$/.test(s);

/** Accept a voice id or a voice name ("Rachel"); unknown names fall back to a description match. */
export async function resolveVoiceId(voice: string | undefined, credentials: Record<string, string>): Promise<string> {
  if (!voice) return DEFAULT_VOICE_ID;
  if (looksLikeVoiceId(voice)) return voice;
  const voices = await listVoices(credentials).catch(() => MOCK_VOICES);
  const byName = voices.find((v) => v.name.toLowerCase() === voice.toLowerCase());
  return (byName ?? pickVoice(voice, voices)).id;
}

function textOf(req: ProviderRequest): string {
  return need((req.params.text ?? req.prompt ?? "").trim() || undefined, "text to speak");
}

async function tts(req: ProviderRequest, ctx: ProviderContext): Promise<ProviderOutput[]> {
  const text = textOf(req);
  const voiceId = await resolveVoiceId(req.params.voiceId, ctx.credentials);
  const res = await client(ctx.credentials).textToSpeech.convertWithTimestamps(
    voiceId,
    {
      text,
      modelId: req.route.endpoint,
      languageCode: req.params.language,
      seed: req.params.seed,
      outputFormat: "mp3_44100_128",
    },
    { abortSignal: ctx.signal },
  );
  const alignment = res.alignment ?? res.normalizedAlignment;
  const words: WordTiming[] = alignment ? wordsFromCharacters(alignment.characters, alignment.characterStartTimesSeconds, alignment.characterEndTimesSeconds) : [];
  const durationMs = alignment?.characterEndTimesSeconds.length ? Math.round((alignment.characterEndTimesSeconds.at(-1) ?? 0) * 1000) : null;
  return [
    { kind: "audio", data: Buffer.from(res.audioBase64, "base64"), mime: "audio/mpeg", ...(durationMs ? { durationSec: durationMs / 1000 } : {}) },
    { kind: "json", json: { text, voiceId, words, durationMs } },
  ];
}

async function sfx(req: ProviderRequest, ctx: ProviderContext): Promise<ProviderOutput[]> {
  const duration = req.durationSec ?? req.params.durationSec;
  const stream = await client(ctx.credentials).textToSoundEffects.convert(
    {
      text: need(req.prompt || undefined, "sound description"),
      durationSeconds: duration ? clamp(duration, 0.5, 30) : undefined,
      modelId: req.route.endpoint === "eleven_text_to_sound_v2" ? "eleven_text_to_sound_v2" : "eleven_text_to_sound_v3",
      outputFormat: "mp3_44100_128",
    },
    { abortSignal: ctx.signal },
  );
  return [{ kind: "audio", data: await streamToBuffer(stream), mime: "audio/mpeg", ...(duration ? { durationSec: duration } : {}) }];
}

async function music(req: ProviderRequest, ctx: ProviderContext): Promise<ProviderOutput[]> {
  const seconds = req.durationSec ?? req.params.durationSec ?? 60;
  const lengthMs = clampInt(seconds * 1000, 3000, 600_000);
  const instrumental = req.params.extra?.force_instrumental;
  const stream = await client(ctx.credentials).music.compose(
    {
      prompt: need(req.prompt || undefined, "music description"),
      musicLengthMs: lengthMs,
      modelId: req.route.endpoint === "music_v1" ? "music_v1" : req.route.endpoint === "music_v2" ? "music_v2" : "music_v2_5",
      seed: req.params.seed,
      forceInstrumental: typeof instrumental === "boolean" ? instrumental : undefined,
      outputFormat: "mp3_44100_128",
    },
    { abortSignal: ctx.signal },
  );
  return [{ kind: "audio", data: await streamToBuffer(stream), mime: "audio/mpeg", durationSec: lengthMs / 1000 }];
}

async function stt(req: ProviderRequest, ctx: ProviderContext): Promise<ProviderOutput[]> {
  const input = need(
    first(
      req.inputs.find((i) => i.role === "source_audio"),
      req.inputs.find((i) => i.role === "source_video"),
      req.inputs.find((i) => i.kind === "audio" || i.kind === "video"),
    ),
    "audio or video to transcribe",
  );
  const sdk = client(ctx.credentials);
  const common = {
    modelId: req.route.endpoint || "scribe_v2",
    languageCode: req.params.language,
    timestampsGranularity: "word" as const,
    diarize: true,
    tagAudioEvents: true,
  };
  const res = ctx.appUrlIsPublic && input.appUrl
    ? await sdk.speechToText.convert({ ...common, cloudStorageUrl: input.appUrl }, { abortSignal: ctx.signal })
    : await sdk.speechToText.convert(
        { ...common, file: { data: await ctx.readInput(input), filename: path.basename(input.localPath), contentType: input.mime } },
        { abortSignal: ctx.signal },
      );
  const words = res.words
    .filter((w) => w.type === "word" && w.start !== undefined)
    .map((w) => ({ text: w.text, startMs: Math.round((w.start ?? 0) * 1000), endMs: Math.round((w.end ?? w.start ?? 0) * 1000), ...(w.speakerId ? { speakerId: w.speakerId } : {}) }));
  const durationMs = res.audioDurationSecs ? Math.round(res.audioDurationSecs * 1000) : (words.at(-1)?.endMs ?? null);
  return [
    { kind: "text", text: res.text, mime: "text/plain" },
    { kind: "json", json: { text: res.text, words, language: res.languageCode, durationMs } },
  ];
}

const TASKS: Record<string, (req: ProviderRequest, ctx: ProviderContext) => Promise<ProviderOutput[]>> = {
  "el-tts": tts,
  "el-sfx": sfx,
  "el-music": music,
  "el-stt": stt,
};

/** Mapper names served by this adapter (route.mapper values in routes/audio.ts). */
export const ELEVENLABS_TASKS = Object.keys(TASKS);

const KIND_TO_TASK: Partial<Record<ProviderRequest["kind"], string>> = {
  "text-to-speech": "el-tts",
  "sound-effect": "el-sfx",
  music: "el-music",
  "speech-to-text": "el-stt",
};

const elevenLabsAdapter: ProviderAdapter = {
  info: {
    id: "elevenlabs",
    label: "ElevenLabs",
    description: "Voices (TTS with word timings), sound effects, music and Scribe transcription.",
    website: "https://elevenlabs.io",
    docsUrl: "https://elevenlabs.io/docs",
    credentialFields: [{ key: "apiKey", label: "API key", secret: true, placeholder: "sk_...", help: "Profile → API keys in the ElevenLabs dashboard." }],
    envVars: ["ELEVENLABS_API_KEY"],
  },

  envCredentials() {
    return env.ELEVENLABS_API_KEY ? { apiKey: env.ELEVENLABS_API_KEY } : null;
  },

  async submit(req, ctx): Promise<SubmitResult> {
    const name = req.route.mapper ?? KIND_TO_TASK[req.kind];
    const task = name ? TASKS[name] : undefined;
    if (!task) throw new ProviderError(`ElevenLabs cannot run ${req.kind} (mapper ${name ?? "none"})`, false);
    try {
      return { type: "completed", outputs: await task(req, ctx) };
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      throw toProviderError(err, req.kind);
    }
  },

  async poll() {
    // Every ElevenLabs task completes synchronously in submit().
    return { type: "failed", error: "ElevenLabs jobs complete synchronously; nothing to poll", retryable: true };
  },

  async testCredentials(credentials) {
    try {
      const user = await client(credentials).user.get();
      return { ok: true, message: `Connected${user.subscription?.tier ? ` (${user.subscription.tier} plan)` : ""}` };
    } catch (err) {
      return { ok: false, message: toProviderError(err, "key check").message };
    }
  },
};

registerProvider(elevenLabsAdapter);

export default elevenLabsAdapter;
