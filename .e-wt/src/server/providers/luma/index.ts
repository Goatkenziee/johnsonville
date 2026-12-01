import "server-only";
/**
 * Provider adapter: Luma Dream Machine API (REST, api.lumalabs.ai/dream-machine/v1).
 * Ray video (text / image-to-video with start + end keyframes, modify-video for v2v) and
 * Photon images (reference, style, character and modify refs). We call the REST API with
 * fetch because the `lumaai` SDK's model unions lag the live lineup (ray-2 only).
 * Luma only accepts public HTTPS media URLs, so image/video inputs need a public APP_URL.
 */
import { env } from "@/server/env";
import { firstInput, inputsWithRole, providerFetchJson, requireField, startFrame, testWith } from "@/server/credentials/fetch";
import { registerProvider } from "../registry";
import { ProviderError, type PollResult, type ProviderAdapter, type ProviderContext, type ProviderRequest, type ResolvedInput, type SubmitResult } from "../types";

const LABEL = "Luma";
const BASE = "https://api.lumalabs.ai/dream-machine/v1";

interface LumaGeneration {
  id: string;
  state: "queued" | "dreaming" | "completed" | "failed";
  failure_reason?: string | null;
  assets?: { video?: string | null; image?: string | null } | null;
}

function headers(credentials: Record<string, string>): Record<string, string> {
  return { authorization: `Bearer ${requireField(credentials, "apiKey", LABEL)}`, "content-type": "application/json", accept: "application/json" };
}

function publicUrl(input: ResolvedInput, ctx: ProviderContext): string {
  if (ctx.appUrlIsPublic && input.appUrl.startsWith("https://")) return input.appUrl;
  throw new ProviderError("Luma only accepts public HTTPS media URLs: set APP_URL to a public https address to use image or video inputs with Luma", false);
}

const LUMA_ASPECTS = new Set(["1:1", "16:9", "9:16", "4:3", "3:4", "21:9", "9:21"]);

/** Build the Luma request (path + body). Exported for tests. */
export function buildLumaRequest(req: ProviderRequest, ctx: ProviderContext): { path: string; body: Record<string, unknown> } {
  const aspect = req.aspectRatio && LUMA_ASPECTS.has(req.aspectRatio) ? req.aspectRatio : undefined;
  const extra = req.route.params ?? {};
  const callback = ctx.appUrlIsPublic && ctx.webhookUrl.startsWith("https://") ? { callback_url: ctx.webhookUrl } : {};
  if (req.model.modality === "image") {
    const refs = inputsWithRole(req.inputs, "reference").filter((i) => i.kind === "image").slice(0, 4);
    const style = firstInput(req.inputs, "style");
    const source = firstInput(req.inputs, "source_image");
    const face = inputsWithRole(req.inputs, "face").slice(0, 4);
    return {
      path: "/generations/image",
      body: {
        prompt: req.prompt,
        model: req.route.endpoint,
        ...(aspect ? { aspect_ratio: aspect } : {}),
        ...(refs.length ? { image_ref: refs.map((r) => ({ url: publicUrl(r, ctx), weight: 0.85 })) } : {}),
        ...(style ? { style_ref: [{ url: publicUrl(style, ctx), weight: 0.8 }] } : {}),
        ...(face.length ? { character_ref: { identity0: { images: face.map((f) => publicUrl(f, ctx)) } } } : {}),
        ...(source ? { modify_image_ref: { url: publicUrl(source, ctx), weight: 1 } } : {}),
        ...callback,
        ...extra,
      },
    };
  }
  if (req.kind === "video-to-video") {
    const src = firstInput(req.inputs, "source_video");
    if (!src) throw new ProviderError("Luma modify-video needs a source video", false);
    const first = firstInput(req.inputs, "start_frame", "reference", "style");
    return {
      path: "/generations/video/modify",
      body: {
        generation_type: "modify_video",
        prompt: req.prompt,
        model: req.route.endpoint,
        mode: "flex_1",
        media: { url: publicUrl(src, ctx) },
        ...(first ? { first_frame: { url: publicUrl(first, ctx) } } : {}),
        ...callback,
        ...extra,
      },
    };
  }
  const start = startFrame(req.inputs);
  const end = firstInput(req.inputs, "end_frame");
  const keyframes: Record<string, unknown> = {};
  if (start) keyframes.frame0 = { type: "image", url: publicUrl(start, ctx) };
  if (end) keyframes.frame1 = { type: "image", url: publicUrl(end, ctx) };
  const res = req.resolution === "540p" || req.resolution === "720p" || req.resolution === "1080p" ? req.resolution : req.resolution === "2160p" || req.resolution === "4k" ? "4k" : "720p";
  return {
    path: "/generations",
    body: {
      generation_type: "video",
      prompt: req.prompt,
      model: req.route.endpoint,
      resolution: res,
      duration: (req.durationSec ?? 5) > 7 ? "10s" : "5s",
      ...(aspect ? { aspect_ratio: aspect } : {}),
      ...(Object.keys(keyframes).length ? { keyframes } : {}),
      ...(req.params.extra?.loop === true ? { loop: true } : {}),
      ...callback,
      ...extra,
    },
  };
}

/** Interpret a generation. Exported for tests. */
export function interpretLuma(g: LumaGeneration, modality: string): PollResult {
  switch (g.state) {
    case "completed": {
      const url = modality === "image" ? g.assets?.image : g.assets?.video;
      if (!url) return { type: "failed", error: "Luma completed without an asset", retryable: false };
      return { type: "completed", outputs: [{ kind: modality === "image" ? "image" : "video", url }] };
    }
    case "failed":
      return { type: "failed", error: `Luma: ${g.failure_reason ?? "generation failed"}`, retryable: false };
    case "dreaming":
      return { type: "pending", message: "Generating with Luma", pollAfterMs: modality === "image" ? 2_500 : 6_000 };
    default:
      return { type: "pending", progress: 0, message: "Queued at Luma", pollAfterMs: modality === "image" ? 2_500 : 6_000 };
  }
}

const lumaAdapter: ProviderAdapter = {
  info: {
    id: "luma",
    label: "Luma AI",
    description: "Ray video with start/end keyframes, video modify, and Photon images with your Luma API key.",
    website: "https://lumalabs.ai/api",
    docsUrl: "https://docs.lumalabs.ai",
    credentialFields: [{ key: "apiKey", label: "API key", secret: true, placeholder: "luma-...", help: "lumalabs.ai/api/keys" }],
    envVars: ["LUMAAI_API_KEY"],
  },

  envCredentials() {
    return env.LUMAAI_API_KEY ? { apiKey: env.LUMAAI_API_KEY } : null;
  },

  async submit(req, ctx): Promise<SubmitResult> {
    const { path, body } = buildLumaRequest(req, ctx);
    const g = await providerFetchJson<LumaGeneration>(`${BASE}${path}`, { label: LABEL, method: "POST", headers: headers(ctx.credentials), body: JSON.stringify(body), signal: ctx.signal });
    if (!g.id) throw new ProviderError("Luma did not return a generation id", true);
    const now = interpretLuma(g, req.model.modality);
    if (now.type === "completed") return now;
    if (now.type === "failed") throw new ProviderError(now.error, false);
    return { type: "pending", externalId: g.id, pollAfterMs: now.pollAfterMs };
  },

  async poll(req, externalId, _state, ctx): Promise<PollResult> {
    try {
      const g = await providerFetchJson<LumaGeneration>(`${BASE}/generations/${encodeURIComponent(externalId)}`, { label: LABEL, headers: headers(ctx.credentials), signal: ctx.signal });
      return interpretLuma(g, req.model.modality);
    } catch (err) {
      if (err instanceof ProviderError && err.status === 404) return { type: "failed", error: "Luma generation not found", retryable: false };
      throw err;
    }
  },

  async cancel(_req, externalId, ctx) {
    await providerFetchJson(`${BASE}/generations/${encodeURIComponent(externalId)}`, { label: LABEL, method: "DELETE", headers: headers(ctx.credentials), signal: ctx.signal });
  },

  async testCredentials(credentials) {
    return testWith(async () => {
      const c = await providerFetchJson<{ credit_balance?: number }>(`${BASE}/credits`, { label: LABEL, headers: headers(credentials), timeoutMs: 15_000 });
      return typeof c.credit_balance === "number" ? `Key valid (${c.credit_balance} credits)` : "Key valid";
    });
  },
};

registerProvider(lumaAdapter);

export default lumaAdapter;
