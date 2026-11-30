import "server-only";
/**
 * Provider adapter: Runway API via @runwayml/sdk (sends the required X-Runway-Version header).
 *  - gen4.5 text/image-to-video, aleph2 video-to-video, magnific video upscale.
 *  - Tasks are polled with tasks.retrieve; outputs are short-lived URLs we copy at once.
 * Inputs use our public URL when reachable, otherwise an ephemeral Runway upload (data
 * URIs are capped at 5 MB, so uploads are the safer default).
 */
import RunwayML, { APIError, toFile } from "@runwayml/sdk";
import type { ImageToVideoCreateParams } from "@runwayml/sdk/resources/image-to-video";
import type { TextToVideoCreateParams } from "@runwayml/sdk/resources/text-to-video";
import type { VideoToVideoCreateParams } from "@runwayml/sdk/resources/video-to-video";
import type { VideoUpscaleCreateParams } from "@runwayml/sdk/resources/video-upscale";
import type { TaskRetrieveResponse } from "@runwayml/sdk/resources/tasks";
import { env } from "@/server/env";
import type { AspectRatio } from "@/lib/types/generation";
import { firstInput, requireField, startFrame, testWith } from "@/server/credentials/fetch";
import { registerProvider } from "../registry";
import { ProviderError, type PollResult, type ProviderAdapter, type ProviderContext, type ProviderRequest, type ResolvedInput, type SubmitResult } from "../types";

const LABEL = "Runway";

function client(credentials: Record<string, string>): RunwayML {
  return new RunwayML({ apiKey: requireField(credentials, "apiKey", LABEL), maxRetries: 1, timeout: 120_000 });
}

function toProviderError(err: unknown, what: string): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof APIError) {
    const status = err.status;
    return new ProviderError(`${LABEL} ${what} failed (${status ?? "network"}): ${err.message}`.slice(0, 800), status === undefined || status === 429 || status >= 500, status);
  }
  return new ProviderError(`${LABEL} ${what} failed: ${err instanceof Error ? err.message : String(err)}`, true);
}

async function inputUri(input: ResolvedInput, ctx: ProviderContext, rw: RunwayML): Promise<string> {
  if (ctx.appUrlIsPublic && input.appUrl.startsWith("https://")) return input.appUrl;
  try {
    const file = await toFile(await ctx.readInput(input), `${input.assetId}.${input.mime.split("/")[1] ?? "bin"}`, { type: input.mime });
    const up = await rw.uploads.createEphemeral({ file }, { signal: ctx.signal });
    return up.uri;
  } catch (err) {
    throw toProviderError(err, "upload");
  }
}

/** gen4.5 ratios (pixel sizes). Exported for tests. */
export function gen45Ratio(aspect: AspectRatio | undefined, textOnly: boolean): ImageToVideoCreateParams.Gen4_5["ratio"] {
  if (textOnly) return aspect === "9:16" || aspect === "3:4" || aspect === "2:3" || aspect === "4:5" ? "720:1280" : "1280:720";
  switch (aspect) {
    case "9:16":
    case "2:3":
      return "720:1280";
    case "3:4":
    case "4:5":
      return "832:1104";
    case "4:3":
    case "5:4":
    case "3:2":
      return "1104:832";
    case "1:1":
      return "960:960";
    case "21:9":
      return "1584:672";
    default:
      return "1280:720";
  }
}

const clampDuration = (d: number | undefined, lo: number, hi: number, fallback: number) => Math.min(hi, Math.max(lo, Math.round(d ?? fallback)));

async function createTask(req: ProviderRequest, ctx: ProviderContext, rw: RunwayML): Promise<string> {
  const model = req.route.endpoint;
  const promptText = (req.prompt || "").slice(0, 1000);
  const extra = (req.route.params ?? {}) as Record<string, unknown>;
  const seed = req.params.seed;
  if (req.kind === "upscale-video") {
    const src = firstInput(req.inputs, "source_video");
    if (!src) throw new ProviderError("Runway upscale needs a source video", false);
    const res = req.resolution === "2160p" || req.resolution === "4k" ? "4k" : req.resolution === "1440p" || req.resolution === "2k" ? "2k" : req.resolution === "1080p" ? "1k" : "4k";
    const body = { model, videoUri: await inputUri(src, ctx, rw), resolution: res, ...extra } as VideoUpscaleCreateParams;
    return (await rw.videoUpscale.create(body, { signal: ctx.signal })).id;
  }
  if (req.kind === "video-to-video") {
    const src = firstInput(req.inputs, "source_video");
    if (!src) throw new ProviderError("Runway Aleph needs a source video", false);
    const ref = firstInput(req.inputs, "reference", "style", "start_frame");
    const body = {
      model,
      videoUri: await inputUri(src, ctx, rw),
      promptText: promptText || undefined,
      seed,
      ...(req.aspectRatio ? { targetAspectRatio: req.aspectRatio === "5:4" ? "4:3" : req.aspectRatio === "4:5" ? "3:4" : req.aspectRatio } : {}),
      ...(ref ? { keyframes: [{ seconds: 0, uri: await inputUri(ref, ctx, rw) }] } : {}),
      ...extra,
    } as VideoToVideoCreateParams;
    return (await rw.videoToVideo.create(body, { signal: ctx.signal })).id;
  }
  const start = startFrame(req.inputs);
  const duration = clampDuration(req.durationSec, 2, 10, 5);
  if (!start) {
    if (!promptText) throw new ProviderError("Runway text-to-video needs a prompt", false);
    const body = { model, promptText, duration, ratio: gen45Ratio(req.aspectRatio, true), seed, ...extra } as TextToVideoCreateParams;
    return (await rw.textToVideo.create(body, { signal: ctx.signal })).id;
  }
  const body = {
    model,
    promptText: promptText || "Natural, cinematic motion.",
    promptImage: [{ uri: await inputUri(start, ctx, rw), position: "first" }],
    duration,
    ratio: gen45Ratio(req.aspectRatio, false),
    seed,
    ...extra,
  } as ImageToVideoCreateParams;
  return (await rw.imageToVideo.create(body, { signal: ctx.signal })).id;
}

/** Interpret a task. Exported for tests. */
export function interpretRunwayTask(task: TaskRetrieveResponse, kind: ProviderRequest["kind"]): PollResult {
  switch (task.status) {
    case "SUCCEEDED": {
      const outputs = task.output.map((url) => ({ kind: kind === "text-to-image" ? ("image" as const) : ("video" as const), url }));
      if (!outputs.length) return { type: "failed", error: "Runway succeeded without output", retryable: false };
      return { type: "completed", outputs };
    }
    case "FAILED":
      return { type: "failed", error: `Runway: ${task.failure}${task.failureCode ? ` (${task.failureCode})` : ""}`.slice(0, 800), retryable: /^INTERNAL/i.test(task.failureCode ?? "") };
    case "CANCELLED":
      return { type: "failed", error: "Runway task was cancelled", retryable: false };
    case "RUNNING":
      return { type: "pending", progress: task.progress, message: "Generating with Runway", pollAfterMs: 5_000 };
    case "THROTTLED":
      return { type: "pending", progress: 0, message: "Waiting for a Runway slot (throttled)", pollAfterMs: 10_000 };
    default:
      return { type: "pending", progress: 0, message: "Queued at Runway", pollAfterMs: 5_000 };
  }
}

const runwayAdapter: ProviderAdapter = {
  info: {
    id: "runway",
    label: "Runway",
    description: "Gen-4.5 video, Aleph video-to-video editing and video upscaling with your Runway API key.",
    website: "https://dev.runwayml.com",
    docsUrl: "https://docs.dev.runwayml.com",
    credentialFields: [{ key: "apiKey", label: "API secret", secret: true, placeholder: "key_...", help: "dev.runwayml.com → API keys" }],
    envVars: ["RUNWAYML_API_SECRET"],
  },

  envCredentials() {
    return env.RUNWAYML_API_SECRET ? { apiKey: env.RUNWAYML_API_SECRET } : null;
  },

  async submit(req, ctx): Promise<SubmitResult> {
    const rw = client(ctx.credentials);
    let id: string;
    try {
      id = await createTask(req, ctx, rw);
    } catch (err) {
      throw toProviderError(err, `${req.kind} submit`);
    }
    return { type: "pending", externalId: id, pollAfterMs: 5_000 };
  },

  async poll(req, externalId, _state, ctx): Promise<PollResult> {
    try {
      return interpretRunwayTask(await client(ctx.credentials).tasks.retrieve(externalId, { signal: ctx.signal }), req.kind);
    } catch (err) {
      const pe = toProviderError(err, "status");
      if (pe.status === 404) return { type: "failed", error: "Runway task not found", retryable: false };
      throw pe;
    }
  },

  async cancel(_req, externalId, ctx) {
    try {
      await client(ctx.credentials).tasks.delete(externalId, { signal: ctx.signal });
    } catch (err) {
      throw toProviderError(err, "cancel");
    }
  },

  async testCredentials(credentials) {
    return testWith(async () => {
      try {
        const org = await client(credentials).organization.retrieve();
        return `Key valid (${org.creditBalance} credits)`;
      } catch (err) {
        throw toProviderError(err, "key check");
      }
    });
  },
};

registerProvider(runwayAdapter);

export default runwayAdapter;
