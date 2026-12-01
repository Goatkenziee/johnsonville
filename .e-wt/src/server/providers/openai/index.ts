import "server-only";
/**
 * Provider adapter: OpenAI Images API (gpt-image-*) via the official `openai` SDK.
 * text-to-image → images.generate; edits / inpaint / reference composition → images.edit
 * with up to 16 input images and an optional mask. Synchronous: completes in submit().
 */
import OpenAI, { toFile } from "openai";
import type { ImageEditParamsNonStreaming, ImageGenerateParamsNonStreaming } from "openai/resources/images";
import { env } from "@/server/env";
import type { AspectRatio, Resolution } from "@/lib/types/generation";
import { firstInput, requireField, testWith } from "@/server/credentials/fetch";
import { registerProvider } from "../registry";
import { ProviderError, type ProviderAdapter, type ProviderOutput, type ProviderRequest, type SubmitResult } from "../types";

const LABEL = "OpenAI";

function client(credentials: Record<string, string>): OpenAI {
  return new OpenAI({
    apiKey: requireField(credentials, "apiKey", LABEL),
    organization: credentials.organization?.trim() || undefined,
    maxRetries: 1,
    timeout: 300_000,
  });
}

function toProviderError(err: unknown, what: string): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof OpenAI.APIError) {
    const status = err.status;
    return new ProviderError(`${LABEL} ${what} failed (${status ?? "network"}): ${err.message}`.slice(0, 800), status === undefined || status === 429 || status >= 500, status);
  }
  return new ProviderError(`${LABEL} ${what} failed: ${err instanceof Error ? err.message : String(err)}`, true);
}

const RATIO: Record<AspectRatio, number> = { "21:9": 21 / 9, "16:9": 16 / 9, "3:2": 1.5, "4:3": 4 / 3, "5:4": 1.25, "1:1": 1, "4:5": 0.8, "3:4": 0.75, "2:3": 2 / 3, "9:16": 9 / 16 };

/**
 * Size for gpt-image models. Standard tiers use the three classic sizes; gpt-image-2+ accepts
 * custom sizes (edges multiple of 16, long edge ≤ 3840, ratio ≤ 3:1) for 2k/4k. Exported for tests.
 */
export function openaiImageSize(model: string, aspect: AspectRatio | undefined, resolution: Resolution | undefined): string {
  const r = aspect ? RATIO[aspect] : 1;
  const flexible = /^gpt-image-2/.test(model);
  if (flexible && (resolution === "2k" || resolution === "4k")) {
    const long = resolution === "4k" ? 3840 : 2048;
    const w = r >= 1 ? long : Math.round((long * r) / 16) * 16;
    const h = r >= 1 ? Math.round(long / r / 16) * 16 : long;
    return `${w}x${h}`;
  }
  if (r > 1.1) return "1536x1024";
  if (r < 0.9) return "1024x1536";
  return "1024x1024";
}

function quality(req: ProviderRequest): "low" | "medium" | "high" | "auto" {
  const q = req.params.quality;
  return q === "draft" ? "low" : q === "standard" ? "medium" : q === "high" ? "high" : "auto";
}

function outputsFrom(data: Array<{ b64_json?: string; url?: string }> | undefined, format: string): ProviderOutput[] {
  const out: ProviderOutput[] = [];
  for (const d of data ?? []) {
    if (d.b64_json) out.push({ kind: "image", data: Buffer.from(d.b64_json, "base64"), mime: `image/${format === "jpeg" ? "jpeg" : format}` });
    else if (d.url) out.push({ kind: "image", url: d.url });
  }
  return out;
}

const EDIT_KINDS = new Set(["image-edit", "image-to-image", "inpaint", "outpaint", "virtual-try-on", "relight", "remove-background"]);

const openaiAdapter: ProviderAdapter = {
  info: {
    id: "openai",
    label: "OpenAI",
    description: "GPT Image generation and multi-image editing with your OpenAI API key.",
    website: "https://platform.openai.com",
    docsUrl: "https://platform.openai.com/docs/guides/image-generation",
    credentialFields: [
      { key: "apiKey", label: "API key", secret: true, placeholder: "sk-...", help: "platform.openai.com/api-keys" },
      { key: "organization", label: "Organization ID", secret: false, optional: true, placeholder: "org-..." },
    ],
    envVars: ["OPENAI_API_KEY"],
  },

  envCredentials() {
    return env.OPENAI_API_KEY ? { apiKey: env.OPENAI_API_KEY } : null;
  },

  async submit(req, ctx): Promise<SubmitResult> {
    const ai = client(ctx.credentials);
    const model = req.route.endpoint;
    const n = Math.min(Math.max(req.params.numOutputs ?? 1, 1), 8);
    const size = openaiImageSize(model, req.aspectRatio, req.resolution);
    const format = "png";
    const prompt = req.prompt || "Generate an image.";
    const images = req.inputs.filter((i) => i.kind === "image" && i.role !== "mask").slice(0, 16);
    const transparent = req.kind === "remove-background";
    try {
      if (EDIT_KINDS.has(req.kind) || images.length) {
        if (!images.length) throw new ProviderError(`${LABEL}: ${req.kind} needs an input image`, false);
        const files = await Promise.all(images.map(async (img, i) => toFile(await ctx.readInput(img), `input-${i}.${img.mime.split("/")[1] ?? "png"}`, { type: img.mime || "image/png" })));
        const mask = firstInput(req.inputs, "mask");
        const params: ImageEditParamsNonStreaming = {
          model,
          prompt,
          image: files,
          n,
          size,
          quality: quality(req),
          output_format: format,
          input_fidelity: "high",
          ...(transparent ? { background: "transparent" as const } : {}),
          ...(mask ? { mask: await toFile(await ctx.readInput(mask), "mask.png", { type: mask.mime || "image/png" }) } : {}),
          ...(req.route.params ?? {}),
        };
        const res = await ai.images.edit(params, { signal: ctx.signal });
        const outputs = outputsFrom(res.data, format);
        if (!outputs.length) throw new ProviderError(`${LABEL} returned no image`, false);
        return { type: "completed", outputs };
      }
      const params: ImageGenerateParamsNonStreaming = {
        model,
        prompt,
        n,
        size,
        quality: quality(req),
        output_format: format,
        moderation: "auto",
        ...(req.route.params ?? {}),
      };
      const res = await ai.images.generate(params, { signal: ctx.signal });
      const outputs = outputsFrom(res.data, format);
      if (!outputs.length) throw new ProviderError(`${LABEL} returned no image`, false);
      return { type: "completed", outputs };
    } catch (err) {
      throw toProviderError(err, "image request");
    }
  },

  async poll() {
    // Image requests complete synchronously in submit().
    return { type: "failed", error: "OpenAI image requests have no pollable state", retryable: false };
  },

  async testCredentials(credentials) {
    return testWith(async () => {
      try {
        const page = await client(credentials).models.list();
        const ids = page.data.map((m) => m.id);
        const image = ids.filter((id) => id.startsWith("gpt-image"));
        return image.length ? `Key valid (image models: ${image.slice(0, 4).join(", ")})` : "Key valid";
      } catch (err) {
        throw toProviderError(err, "key check");
      }
    });
  },
};

registerProvider(openaiAdapter);

export default openaiAdapter;
