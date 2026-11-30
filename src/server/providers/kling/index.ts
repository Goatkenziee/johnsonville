import "server-only";
/**
 * Provider adapter: Kling official API (no SDK).
 * Auth: either an API key (Bearer) or the classic Access Key + Secret Key pair, from which a
 * short-lived HS256 JWT is minted per request (iss = access key, exp = now + 30 min,
 * nbf = now - 5 s) with `jose`.
 * Endpoints: /v1/videos/text2video, /v1/videos/image2video (start + end frame),
 * /v1/videos/lip-sync, /v1/images/generations; poll with GET <path>/<task_id>.
 * Images are sent as public URLs when reachable, else as raw base64 (Kling's format).
 */
import { SignJWT } from "jose";
import { env } from "@/server/env";
import { firstInput, inputsWithRole, providerFetchJson, startFrame, testWith } from "@/server/credentials/fetch";
import { registerProvider } from "../registry";
import { ProviderError, type PollResult, type ProviderAdapter, type ProviderContext, type ProviderRequest, type ResolvedInput, type SubmitResult } from "../types";

const LABEL = "Kling";
export const KLING_DEFAULT_BASE = "https://api-singapore.klingai.com";

/** Mint the HS256 JWT Kling expects. Exported for tests. */
export async function klingJwt(accessKey: string, secretKey: string, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(accessKey)
    .setExpirationTime(nowSec + 1800)
    .setNotBefore(nowSec - 5)
    .sign(new TextEncoder().encode(secretKey));
}

export async function klingAuthHeader(credentials: Record<string, string>): Promise<string> {
  const apiKey = credentials.apiKey?.trim();
  if (apiKey) return `Bearer ${apiKey}`;
  const ak = credentials.accessKey?.trim();
  const sk = credentials.secretKey?.trim();
  if (!ak || !sk) throw new ProviderError("Kling credentials need an API key or an access key + secret key", false, 401);
  return `Bearer ${await klingJwt(ak, sk)}`;
}

function baseUrl(credentials: Record<string, string>): string {
  return (credentials.baseUrl?.trim() || KLING_DEFAULT_BASE).replace(/\/+$/, "");
}

interface KlingEnvelope<T> {
  code: number;
  message?: string;
  request_id?: string;
  data?: T;
}

interface KlingTask {
  task_id: string;
  task_status: "submitted" | "processing" | "succeed" | "failed";
  task_status_msg?: string;
  task_result?: { videos?: Array<{ id?: string; url: string; duration?: string }>; images?: Array<{ index?: number; url: string }> };
}

async function call<T>(credentials: Record<string, string>, path: string, init: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T> {
  const env_ = await providerFetchJson<KlingEnvelope<T>>(`${baseUrl(credentials)}${path}`, {
    label: LABEL,
    method: init.method ?? "GET",
    headers: { authorization: await klingAuthHeader(credentials), "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
  });
  if (env_.code !== 0 || !env_.data) {
    // 1xxx = auth/account, 1300s = policy/content, 5xxx = server side.
    const retryable = env_.code >= 5000 || env_.code === 1302 || env_.code === 1303;
    throw new ProviderError(`Kling: ${env_.message ?? "request failed"} (code ${env_.code})`, retryable);
  }
  return env_.data;
}

async function image(input: ResolvedInput, ctx: ProviderContext): Promise<string> {
  if (ctx.appUrlIsPublic && input.appUrl.startsWith("https://")) return input.appUrl;
  return (await ctx.readInput(input)).toString("base64");
}

const KLING_VIDEO_ASPECTS = new Set(["16:9", "9:16", "1:1"]);
const KLING_IMAGE_ASPECTS = new Set(["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9"]);

/** Build path + body for a Kling task. Exported for tests. */
export async function buildKlingRequest(req: ProviderRequest, ctx: ProviderContext): Promise<{ path: string; body: Record<string, unknown> }> {
  const model_name = req.route.endpoint;
  const extra = req.route.params ?? {};
  const callback = ctx.appUrlIsPublic && ctx.webhookUrl.startsWith("https://") ? { callback_url: ctx.webhookUrl } : {};
  const external = { external_task_id: ctx.generationId };
  if (req.model.modality === "image") {
    const ref = firstInput(req.inputs, "reference", "source_image", "style");
    return {
      path: "/v1/images/generations",
      body: {
        model_name,
        prompt: req.prompt,
        negative_prompt: req.negativePrompt,
        n: Math.min(Math.max(req.params.numOutputs ?? 1, 1), 9),
        ...(req.aspectRatio && KLING_IMAGE_ASPECTS.has(req.aspectRatio) ? { aspect_ratio: req.aspectRatio } : {}),
        ...(req.resolution === "2k" || req.resolution === "4k" ? { resolution: "2k" } : {}),
        ...(ref ? { image: await image(ref, ctx) } : {}),
        ...callback,
        ...external,
        ...extra,
      },
    };
  }
  if (req.kind === "lipsync") {
    const video = firstInput(req.inputs, "source_video");
    const audio = firstInput(req.inputs, "source_audio");
    if (!video) throw new ProviderError("Kling lip-sync needs a source video", false);
    if (!(ctx.appUrlIsPublic && video.appUrl.startsWith("https://"))) throw new ProviderError("Kling lip-sync needs a public APP_URL so Kling can fetch the video", false);
    const input: Record<string, unknown> = { video_url: video.appUrl };
    if (audio) {
      Object.assign(input, { mode: "audio2video", audio_type: "file", audio_file: (await ctx.readInput(audio)).toString("base64") });
    } else {
      const text = req.params.text ?? req.prompt;
      if (!text) throw new ProviderError("Kling lip-sync needs driving audio or text", false);
      Object.assign(input, { mode: "text2video", text: text.slice(0, 120), voice_id: req.params.voiceId ?? "genshin_vindi2", voice_language: req.params.language?.startsWith("zh") ? "zh" : "en" });
    }
    return { path: "/v1/videos/lip-sync", body: { input, ...callback, ...external } };
  }
  const duration = (req.durationSec ?? 5) > 7 ? "10" : "5";
  const common = {
    model_name,
    prompt: req.prompt,
    negative_prompt: req.negativePrompt,
    mode: req.params.quality === "draft" ? "std" : "pro",
    duration,
    ...(req.params.audio !== undefined ? { sound: req.params.audio ? "on" : "off" } : {}),
    ...callback,
    ...external,
  };
  const start = startFrame(req.inputs);
  const end = firstInput(req.inputs, "end_frame");
  if (start || end) {
    return {
      path: "/v1/videos/image2video",
      body: { ...common, ...(start ? { image: await image(start, ctx) } : {}), ...(end ? { image_tail: await image(end, ctx) } : {}), ...extra },
    };
  }
  const refs = inputsWithRole(req.inputs, "reference").filter((i) => i.kind === "image");
  if (req.kind === "reference-to-video" && refs.length) {
    return {
      path: "/v1/videos/multi-image2video",
      body: { ...common, image_list: await Promise.all(refs.slice(0, 4).map(async (r) => ({ image: await image(r, ctx) }))), aspect_ratio: req.aspectRatio && KLING_VIDEO_ASPECTS.has(req.aspectRatio) ? req.aspectRatio : "16:9", ...extra },
    };
  }
  return {
    path: "/v1/videos/text2video",
    body: { ...common, aspect_ratio: req.aspectRatio && KLING_VIDEO_ASPECTS.has(req.aspectRatio) ? req.aspectRatio : "16:9", ...extra },
  };
}

/** Interpret a task. Exported for tests. */
export function interpretKlingTask(t: KlingTask, modality: string): PollResult {
  switch (t.task_status) {
    case "succeed": {
      const outputs = [
        ...(t.task_result?.videos ?? []).map((v) => ({ kind: "video" as const, url: v.url, durationSec: v.duration ? Number(v.duration) : undefined })),
        ...(t.task_result?.images ?? []).map((i) => ({ kind: "image" as const, url: i.url })),
      ];
      if (!outputs.length) return { type: "failed", error: "Kling succeeded without output", retryable: false };
      return { type: "completed", outputs };
    }
    case "failed":
      return { type: "failed", error: `Kling: ${t.task_status_msg ?? "generation failed"}`, retryable: false };
    case "processing":
      return { type: "pending", message: "Generating with Kling", pollAfterMs: modality === "image" ? 3_000 : 8_000 };
    default:
      return { type: "pending", progress: 0, message: "Queued at Kling", pollAfterMs: modality === "image" ? 3_000 : 8_000 };
  }
}

const klingAdapter: ProviderAdapter = {
  info: {
    id: "kling",
    label: "Kling AI",
    description: "Kling video (text/image-to-video with end frames, lip-sync) and Kling images via the official API.",
    website: "https://klingai.com/global/dev",
    docsUrl: "https://app.klingai.com/global/dev/document-api",
    credentialFields: [
      { key: "apiKey", label: "API key", secret: true, optional: true, help: "New-style API key. Leave empty to use an access key + secret key." },
      { key: "accessKey", label: "Access key", secret: false, optional: true },
      { key: "secretKey", label: "Secret key", secret: true, optional: true },
      { key: "baseUrl", label: "API base URL", secret: false, optional: true, placeholder: KLING_DEFAULT_BASE },
    ],
    envVars: ["KLING_ACCESS_KEY", "KLING_SECRET_KEY"],
  },

  envCredentials() {
    return env.KLING_ACCESS_KEY && env.KLING_SECRET_KEY ? { accessKey: env.KLING_ACCESS_KEY, secretKey: env.KLING_SECRET_KEY } : null;
  },

  async submit(req, ctx): Promise<SubmitResult> {
    const { path, body } = await buildKlingRequest(req, ctx);
    const task = await call<KlingTask>(ctx.credentials, path, { method: "POST", body, signal: ctx.signal });
    return { type: "pending", externalId: task.task_id, state: { path }, pollAfterMs: req.model.modality === "image" ? 3_000 : 8_000 };
  },

  async poll(req, externalId, state, ctx): Promise<PollResult> {
    const path = typeof state.path === "string" ? state.path : req.model.modality === "image" ? "/v1/images/generations" : "/v1/videos/text2video";
    const task = await call<KlingTask>(ctx.credentials, `${path}/${encodeURIComponent(externalId)}`, { signal: ctx.signal });
    return interpretKlingTask(task, req.model.modality);
  },

  async testCredentials(credentials) {
    return testWith(async () => {
      // Listing tasks is a cheap authenticated read.
      await call<unknown>(credentials, "/v1/videos/text2video?pageNum=1&pageSize=1", {});
      return "Kling credentials are valid";
    });
  },
};

registerProvider(klingAdapter);

export default klingAdapter;
