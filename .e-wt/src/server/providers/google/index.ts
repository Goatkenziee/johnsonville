import "server-only";
/**
 * Provider adapter: Google Gemini API via @google/genai.
 *  - Veo video: models.generateVideos → long-running operation polled across job runs with
 *    operations.getVideosOperation (operation rebuilt from its name) → the video file is
 *    downloaded with the API key (Gemini file URIs need `x-goog-api-key`, so we hand bytes
 *    to the worker instead of a URL).
 *  - Nano Banana images: models.generateContent with IMAGE response modality; reference /
 *    source images are sent inline so this works for generation and editing.
 */
import { GenerateVideosOperation, GoogleGenAI, Modality, VideoGenerationReferenceType, type GenerateVideosParameters, type Part } from "@google/genai";
import { env } from "@/server/env";
import { firstInput, inputsWithRole, providerFetchBuffer, requireField, startFrame, testWith } from "@/server/credentials/fetch";
import { registerProvider } from "../registry";
import { ProviderError, type PollResult, type ProviderAdapter, type ProviderContext, type ProviderOutput, type ProviderRequest, type SubmitResult } from "../types";

const LABEL = "Google Gemini";

function apiKey(credentials: Record<string, string>): string {
  return requireField(credentials, "apiKey", LABEL);
}

function client(credentials: Record<string, string>): GoogleGenAI {
  return new GoogleGenAI({ apiKey: apiKey(credentials) });
}

/** SDK ApiError carries `status`; map to retryability. */
function toProviderError(err: unknown, what: string): ProviderError {
  if (err instanceof ProviderError) return err;
  const status = (err as { status?: number })?.status;
  const msg = err instanceof Error ? err.message : String(err);
  return new ProviderError(`${LABEL} ${what} failed${status ? ` (${status})` : ""}: ${msg}`.slice(0, 800), status === undefined || status === 429 || status >= 500, status);
}

async function imagePart(ctx: ProviderContext, input: ProviderRequest["inputs"][number]): Promise<{ imageBytes: string; mimeType: string }> {
  return { imageBytes: (await ctx.readInput(input)).toString("base64"), mimeType: input.mime || "image/png" };
}

const VEO_DURATIONS = [4, 6, 8];

/** Build generateVideos params for Veo. Exported for tests. */
export async function buildVeoParams(req: ProviderRequest, ctx: ProviderContext): Promise<GenerateVideosParameters> {
  const duration = VEO_DURATIONS.reduce((best, d) => (Math.abs(d - (req.durationSec ?? 8)) < Math.abs(best - (req.durationSec ?? 8)) ? d : best), 8);
  const params: GenerateVideosParameters = {
    model: req.route.endpoint,
    prompt: req.prompt || undefined,
    config: {
      numberOfVideos: 1,
      aspectRatio: req.aspectRatio === "9:16" ? "9:16" : "16:9",
      resolution: req.resolution === "1080p" ? "1080p" : req.resolution === "2160p" || req.resolution === "4k" ? "4k" : "720p",
      durationSeconds: duration,
      negativePrompt: req.negativePrompt,
      seed: req.params.seed,
      ...(req.params.audio === false ? { generateAudio: false } : {}),
      ...(req.route.params ?? {}),
    },
  };
  const config = params.config!;
  switch (req.kind) {
    case "image-to-video":
    case "frames-to-video": {
      const start = startFrame(req.inputs);
      if (!start) throw new ProviderError("Veo image-to-video needs a start frame", false);
      params.image = await imagePart(ctx, start);
      const end = firstInput(req.inputs, "end_frame");
      if (end) config.lastFrame = await imagePart(ctx, end);
      break;
    }
    case "reference-to-video": {
      const refs = inputsWithRole(req.inputs, "reference", "style").filter((i) => i.kind === "image").slice(0, 3);
      if (!refs.length) throw new ProviderError("Veo reference-to-video needs at least one reference image", false);
      config.referenceImages = await Promise.all(
        refs.map(async (r) => ({
          image: await imagePart(ctx, r),
          referenceType: r.role === "style" ? VideoGenerationReferenceType.STYLE : VideoGenerationReferenceType.ASSET,
        })),
      );
      config.durationSeconds = 8;
      break;
    }
    case "extend-video": {
      const src = firstInput(req.inputs, "source_video");
      if (!src) throw new ProviderError("Veo extend needs a source video", false);
      params.video = { videoBytes: (await ctx.readInput(src)).toString("base64"), mimeType: src.mime || "video/mp4" };
      config.resolution = "720p";
      delete config.durationSeconds;
      break;
    }
    default:
      break;
  }
  return params;
}

function interpretOperation(op: GenerateVideosOperation): PollResult | null {
  if (!op.done) return null;
  if (op.error) {
    const code = typeof op.error.code === "number" ? op.error.code : undefined;
    return { type: "failed", error: `Veo: ${String(op.error.message ?? JSON.stringify(op.error))}`.slice(0, 800), retryable: code === 429 || (code !== undefined && code >= 500) };
  }
  const videos = op.response?.generatedVideos ?? [];
  if (!videos.length) {
    const reasons = op.response?.raiMediaFilteredReasons?.join("; ");
    return { type: "failed", error: `Veo returned no video${reasons ? ` (filtered: ${reasons})` : ""}`, retryable: false };
  }
  return null;
}

async function videoOutputs(op: GenerateVideosOperation, credentials: Record<string, string>, signal: AbortSignal): Promise<ProviderOutput[]> {
  const outputs: ProviderOutput[] = [];
  for (const g of op.response?.generatedVideos ?? []) {
    const v = g.video;
    if (!v) continue;
    if (v.videoBytes) {
      outputs.push({ kind: "video", data: Buffer.from(v.videoBytes, "base64"), mime: v.mimeType ?? "video/mp4" });
    } else if (v.uri) {
      const { data, mime } = await providerFetchBuffer(v.uri, { label: LABEL, headers: { "x-goog-api-key": apiKey(credentials) }, signal });
      outputs.push({ kind: "video", data, mime: v.mimeType ?? mime ?? "video/mp4" });
    }
  }
  return outputs;
}

const IMAGE_ASPECTS = new Set(["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"]);

async function generateImages(req: ProviderRequest, ctx: ProviderContext): Promise<SubmitResult> {
  const ai = client(ctx.credentials);
  const images = req.inputs.filter((i) => i.kind === "image" && i.role !== "mask").slice(0, 14);
  const parts: Part[] = [];
  for (const img of images) {
    parts.push({ inlineData: { data: (await ctx.readInput(img)).toString("base64"), mimeType: img.mime || "image/png" } });
  }
  parts.push({ text: req.prompt || "Generate an image." });
  const size = req.resolution === "4k" ? "4K" : req.resolution === "2k" ? "2K" : req.resolution === "1k" ? "1K" : undefined;
  const count = Math.min(Math.max(req.params.numOutputs ?? 1, 1), 4);
  const outputs: ProviderOutput[] = [];
  // The image models return one image per call; fan out for multiple outputs.
  const results = await Promise.all(
    Array.from({ length: count }, async () => {
      try {
        return await ai.models.generateContent({
          model: req.route.endpoint,
          contents: [{ role: "user", parts }],
          config: {
            responseModalities: [Modality.IMAGE, Modality.TEXT],
            imageConfig: {
              ...(req.aspectRatio && IMAGE_ASPECTS.has(req.aspectRatio) ? { aspectRatio: req.aspectRatio } : {}),
              ...(size ? { imageSize: size } : {}),
            },
            ...(req.params.seed !== undefined ? { seed: req.params.seed } : {}),
            abortSignal: ctx.signal,
          },
        });
      } catch (err) {
        throw toProviderError(err, "image generation");
      }
    }),
  );
  let refusal = "";
  for (const r of results) {
    for (const cand of r.candidates ?? []) {
      for (const p of cand.content?.parts ?? []) {
        if (p.inlineData?.data) outputs.push({ kind: "image", data: Buffer.from(p.inlineData.data, "base64"), mime: p.inlineData.mimeType ?? "image/png" });
        else if (p.text) refusal = p.text;
      }
      if (cand.finishReason && cand.finishReason !== "STOP" && !refusal) refusal = `finish reason ${cand.finishReason}`;
    }
    if (r.promptFeedback?.blockReason) refusal = `blocked: ${r.promptFeedback.blockReason}`;
  }
  if (!outputs.length) throw new ProviderError(`${LABEL} returned no image${refusal ? ` (${refusal.slice(0, 300)})` : ""}`, false);
  return { type: "completed", outputs };
}

const googleAdapter: ProviderAdapter = {
  info: {
    id: "google",
    label: "Google Gemini API",
    description: "Veo video and Nano Banana (Gemini image) generation and editing with your Gemini API key.",
    website: "https://ai.google.dev",
    docsUrl: "https://ai.google.dev/gemini-api/docs",
    credentialFields: [{ key: "apiKey", label: "Gemini API key", secret: true, placeholder: "AIza...", help: "aistudio.google.com/apikey" }],
    envVars: ["GEMINI_API_KEY"],
  },

  envCredentials() {
    return env.GEMINI_API_KEY ? { apiKey: env.GEMINI_API_KEY } : null;
  },

  async submit(req, ctx): Promise<SubmitResult> {
    if (req.model.modality === "image") return generateImages(req, ctx);
    const params = await buildVeoParams(req, ctx);
    let op: GenerateVideosOperation;
    try {
      op = await client(ctx.credentials).models.generateVideos(params);
    } catch (err) {
      throw toProviderError(err, "video submit");
    }
    const early = interpretOperation(op);
    if (early?.type === "failed") throw new ProviderError(early.error, early.retryable ?? false);
    if (op.done) return { type: "completed", outputs: await videoOutputs(op, ctx.credentials, ctx.signal) };
    if (!op.name) throw new ProviderError("Veo did not return an operation name", true);
    return { type: "pending", externalId: op.name, pollAfterMs: 10_000 };
  },

  async poll(_req, externalId, _state, ctx): Promise<PollResult> {
    const ref = new GenerateVideosOperation();
    ref.name = externalId;
    let op: GenerateVideosOperation;
    try {
      op = await client(ctx.credentials).operations.getVideosOperation({ operation: ref });
    } catch (err) {
      const pe = toProviderError(err, "status");
      if (pe.status === 404) return { type: "failed", error: "Veo operation not found (expired)", retryable: false };
      throw pe;
    }
    const result = interpretOperation(op);
    if (result) return result;
    if (!op.done) return { type: "pending", message: "Generating with Veo", pollAfterMs: 10_000 };
    const outputs = await videoOutputs(op, ctx.credentials, ctx.signal);
    if (!outputs.length) return { type: "failed", error: "Veo completed without a downloadable video", retryable: false };
    return { type: "completed", outputs };
  },

  async testCredentials(credentials) {
    return testWith(async () => {
      try {
        const pager = await client(credentials).models.list({ config: { pageSize: 1 } });
        return pager.page.length ? "Gemini API key is valid" : "Gemini API key accepted";
      } catch (err) {
        throw toProviderError(err, "key check");
      }
    });
  },
};

registerProvider(googleAdapter);

export default googleAdapter;
