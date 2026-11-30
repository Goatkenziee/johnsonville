import "server-only";
/**
 * Provider adapter: MiniMax official API (api.minimax.io, Bearer key, no SDK).
 *  - Video: POST /v2/video_generation (H3 family, content items with first/last frame or
 *    reference roles), poll GET /v2/query/video_generation/{task_id} → content.url.
 *  - Speech: POST /v1/t2a_v2 (synchronous, output_format "url").
 *  - Music: POST /v1/music_generation (synchronous, output_format "url"; closed to new
 *    accounts since 2026-08-20 — existing paying accounts keep access).
 */
import { env } from "@/server/env";
import { firstInput, inputsWithRole, providerFetchJson, requireField, startFrame, testWith } from "@/server/credentials/fetch";
import { registerProvider } from "../registry";
import { ProviderError, type PollResult, type ProviderAdapter, type ProviderContext, type ProviderRequest, type ResolvedInput, type SubmitResult } from "../types";

const LABEL = "MiniMax";
export const MINIMAX_DEFAULT_BASE = "https://api.minimax.io";

function base(credentials: Record<string, string>): string {
  return (credentials.baseUrl?.trim() || MINIMAX_DEFAULT_BASE).replace(/\/+$/, "");
}

function headers(credentials: Record<string, string>): Record<string, string> {
  return { authorization: `Bearer ${requireField(credentials, "apiKey", LABEL)}`, "content-type": "application/json" };
}

interface BaseResp {
  base_resp?: { status_code: number; status_msg?: string };
}

function checkBase(r: BaseResp, what: string): void {
  const code = r.base_resp?.status_code;
  if (code !== undefined && code !== 0) {
    // 1002 rate limit, 1000/1001/1024/1033 server-side; 1004 auth, 1008 balance, 1026 sensitive content.
    const retryable = [1000, 1001, 1002, 1024, 1033].includes(code);
    throw new ProviderError(`MiniMax ${what}: ${r.base_resp?.status_msg ?? "error"} (${code})`, retryable);
  }
}

async function mediaUrl(input: ResolvedInput, ctx: ProviderContext): Promise<string> {
  if (ctx.appUrlIsPublic && input.appUrl.startsWith("https://")) return input.appUrl;
  return ctx.dataUri(input);
}

const H3_RATIOS = new Set(["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]);

/** Build the v2 video body. Exported for tests. */
export async function buildMinimaxVideoBody(req: ProviderRequest, ctx: ProviderContext): Promise<Record<string, unknown>> {
  const model = req.route.endpoint;
  const isMax = /Max/i.test(model);
  const content: Array<Record<string, unknown>> = [{ type: "text", text: (req.prompt || "Cinematic shot.").slice(0, 7000) }];
  const start = startFrame(req.inputs);
  const end = firstInput(req.inputs, "end_frame");
  let imageMode = false;
  if (start) {
    content.push({ type: "image_url", image_url: { url: await mediaUrl(start, ctx) }, role: "first_frame" });
    imageMode = true;
  }
  if (end) {
    content.push({ type: "image_url", image_url: { url: await mediaUrl(end, ctx) }, role: "last_frame" });
    imageMode = true;
  }
  if (!imageMode) {
    for (const r of inputsWithRole(req.inputs, "reference", "style", "face").filter((i) => i.kind === "image").slice(0, 9)) {
      content.push({ type: "image_url", image_url: { url: await mediaUrl(r, ctx) }, role: "reference_image" });
    }
    for (const v of inputsWithRole(req.inputs, "source_video", "driving_video").slice(0, 3)) {
      content.push({ type: "video_url", video_url: { url: await mediaUrl(v, ctx) }, role: "reference_video" });
    }
    for (const a of inputsWithRole(req.inputs, "source_audio").slice(0, 3)) {
      content.push({ type: "audio_url", audio_url: { url: await mediaUrl(a, ctx) }, role: "reference_audio" });
    }
  }
  const minDur = isMax ? 5 : 4;
  const duration = Math.min(15, Math.max(minDur, Math.round(req.durationSec ?? 6)));
  const resolution = req.resolution === "480p" ? "480P" : !isMax && (req.resolution === "1440p" || req.resolution === "2k" || req.resolution === "2160p" || req.resolution === "4k") ? "2K" : "768P";
  const ratio = imageMode ? "adaptive" : req.aspectRatio && H3_RATIOS.has(req.aspectRatio) ? req.aspectRatio : "16:9";
  return {
    model,
    content,
    resolution,
    duration,
    ratio,
    ...(req.params.audio === false ? { generate_audio: false } : {}),
    ...(ctx.appUrlIsPublic && ctx.webhookUrl.startsWith("https://") ? { callback_url: ctx.webhookUrl } : {}),
    ...(req.route.params ?? {}),
  };
}

interface V2Task {
  id?: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  error?: { code?: string; message?: string };
  content?: { url?: string };
  duration?: number;
}

/** Interpret a v2 task. Exported for tests. */
export function interpretMinimaxTask(t: V2Task): PollResult {
  switch (t.status) {
    case "succeeded":
      if (!t.content?.url) return { type: "failed", error: "MiniMax succeeded without a video URL", retryable: false };
      return { type: "completed", outputs: [{ kind: "video", url: t.content.url, mime: "video/mp4", durationSec: t.duration }] };
    case "failed":
      return { type: "failed", error: `MiniMax: ${t.error?.message ?? "generation failed"}`, retryable: false };
    case "cancelled":
      return { type: "failed", error: "MiniMax task was cancelled", retryable: false };
    case "running":
      return { type: "pending", message: "Generating with MiniMax", pollAfterMs: 8_000 };
    default:
      return { type: "pending", progress: 0, message: "Queued at MiniMax", pollAfterMs: 8_000 };
  }
}

async function speech(req: ProviderRequest, ctx: ProviderContext): Promise<SubmitResult> {
  const text = (req.params.text ?? req.prompt ?? "").trim();
  if (!text) throw new ProviderError("MiniMax speech needs text", false);
  const r = await providerFetchJson<BaseResp & { data?: { audio?: string; status?: number }; extra_info?: { audio_length?: number; audio_format?: string } }>(`${base(ctx.credentials)}/v1/t2a_v2`, {
    label: LABEL,
    method: "POST",
    headers: headers(ctx.credentials),
    signal: ctx.signal,
    timeoutMs: 180_000,
    body: JSON.stringify({
      model: req.route.endpoint,
      text: text.slice(0, 10_000),
      stream: false,
      output_format: "url",
      voice_setting: { voice_id: req.params.voiceId || "English_Graceful_Lady", speed: 1, vol: 1, pitch: 0 },
      audio_setting: { format: "mp3", sample_rate: 32000, bitrate: 128000, channel: 1 },
      ...(req.params.language ? { language_boost: "auto" } : {}),
      ...(req.route.params ?? {}),
    }),
  });
  checkBase(r, "speech");
  const audio = r.data?.audio;
  if (!audio) throw new ProviderError("MiniMax speech returned no audio", false);
  const durationSec = r.extra_info?.audio_length ? r.extra_info.audio_length / 1000 : undefined;
  return /^https?:/.test(audio)
    ? { type: "completed", outputs: [{ kind: "audio", url: audio, mime: "audio/mpeg", durationSec }] }
    : { type: "completed", outputs: [{ kind: "audio", data: Buffer.from(audio, "hex"), mime: "audio/mpeg", durationSec }] };
}

async function music(req: ProviderRequest, ctx: ProviderContext): Promise<SubmitResult> {
  const prompt = (req.prompt || "").slice(0, 2000);
  const lyrics = typeof req.params.extra?.lyrics === "string" ? req.params.extra.lyrics : req.params.text;
  const instrumental = !lyrics;
  const r = await providerFetchJson<BaseResp & { data?: { audio?: string; status?: number }; extra_info?: { music_duration?: number } }>(`${base(ctx.credentials)}/v1/music_generation`, {
    label: LABEL,
    method: "POST",
    headers: headers(ctx.credentials),
    signal: ctx.signal,
    timeoutMs: 600_000,
    body: JSON.stringify({
      model: req.route.endpoint,
      prompt: prompt || "Cinematic instrumental score.",
      ...(lyrics ? { lyrics: lyrics.slice(0, 3500) } : { is_instrumental: instrumental }),
      output_format: "url",
      audio_setting: { sample_rate: 44100, bitrate: 256000, format: "mp3" },
      ...(req.route.params ?? {}),
    }),
  });
  checkBase(r, "music");
  const audio = r.data?.audio;
  if (!audio) throw new ProviderError("MiniMax music returned no audio", false);
  const durationSec = r.extra_info?.music_duration ? r.extra_info.music_duration / 1000 : undefined;
  return /^https?:/.test(audio)
    ? { type: "completed", outputs: [{ kind: "audio", url: audio, mime: "audio/mpeg", durationSec }] }
    : { type: "completed", outputs: [{ kind: "audio", data: Buffer.from(audio, "hex"), mime: "audio/mpeg", durationSec }] };
}

const minimaxAdapter: ProviderAdapter = {
  info: {
    id: "minimax",
    label: "MiniMax",
    description: "MiniMax H3 video (keyframes and references), speech and music with your MiniMax API key.",
    website: "https://platform.minimax.io",
    docsUrl: "https://platform.minimax.io/docs",
    credentialFields: [
      { key: "apiKey", label: "API key", secret: true, help: "platform.minimax.io → API keys" },
      { key: "baseUrl", label: "API base URL", secret: false, optional: true, placeholder: MINIMAX_DEFAULT_BASE, help: "Use https://api.minimaxi.com for mainland China accounts." },
    ],
    envVars: ["MINIMAX_API_KEY"],
  },

  envCredentials() {
    return env.MINIMAX_API_KEY ? { apiKey: env.MINIMAX_API_KEY } : null;
  },

  async submit(req, ctx): Promise<SubmitResult> {
    if (req.kind === "text-to-speech") return speech(req, ctx);
    if (req.kind === "music") return music(req, ctx);
    const body = await buildMinimaxVideoBody(req, ctx);
    const r = await providerFetchJson<{ task_id?: string } & BaseResp>(`${base(ctx.credentials)}/v2/video_generation`, {
      label: LABEL,
      method: "POST",
      headers: headers(ctx.credentials),
      body: JSON.stringify(body),
      signal: ctx.signal,
      timeoutMs: 120_000,
    });
    checkBase(r, "video submit");
    if (!r.task_id) throw new ProviderError("MiniMax did not return a task id", false);
    return { type: "pending", externalId: r.task_id, pollAfterMs: 10_000 };
  },

  async poll(_req, externalId, _state, ctx): Promise<PollResult> {
    const r = await providerFetchJson<{ task?: V2Task } & Partial<V2Task>>(`${base(ctx.credentials)}/v2/query/video_generation/${encodeURIComponent(externalId)}`, {
      label: LABEL,
      headers: headers(ctx.credentials),
      signal: ctx.signal,
    });
    const task = r.task ?? (r.status ? (r as V2Task) : undefined);
    if (!task) throw new ProviderError("MiniMax returned an unexpected task shape", true);
    return interpretMinimaxTask(task);
  },

  async cancel(_req, externalId, ctx) {
    await providerFetchJson(`${base(ctx.credentials)}/v2/video_generation/${encodeURIComponent(externalId)}`, { label: LABEL, method: "DELETE", headers: headers(ctx.credentials), signal: ctx.signal });
  },

  async testCredentials(credentials) {
    return testWith(async () => {
      const r = await providerFetchJson<BaseResp>(`${base(credentials)}/v1/files/list?purpose=video_generation`, { label: LABEL, headers: headers(credentials), timeoutMs: 15_000 });
      checkBase(r, "key check");
      return "MiniMax key is valid";
    });
  },
};

registerProvider(minimaxAdapter);

export default minimaxAdapter;
