import "server-only";
/**
 * CONTRACT (owner: WP4 director). Claude access for the whole app. When
 * ANTHROPIC_API_KEY is unset, `llmAvailable()` is false and callers use their
 * deterministic fallbacks (mock planner etc.).
 *
 * Every call goes through the beta Messages API so the server-side refusal fallback
 * (`server-side-fallback-2026-07-01` + `fallbacks: "default"`) is always on. Structured
 * outputs use `output_config.format` built with the SDK's zod helper (which also rewrites
 * JSON-schema keywords the API does not accept, e.g. numeric min/max); we validate the
 * reply with the original zod schema ourselves so constraint violations can be repaired
 * with one corrective follow-up instead of failing the whole stage.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type {
  BetaContentBlockParam,
  BetaMessage,
  BetaMessageParam,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { ZodType } from "zod";
import { env } from "@/server/env";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** Beta header that enables the server-side refusal fallback chain. */
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
/** Requests above this many output tokens are streamed (avoids HTTP idle timeouts). */
const STREAM_THRESHOLD_TOKENS = 16_000;
const DEFAULT_MAX_TOKENS = 16_000;

export class LlmError extends Error {
  constructor(
    message: string,
    public code: "unavailable" | "refusal" | "max_tokens" | "invalid_output" | "api_error" | "aborted",
  ) {
    super(message);
    this.name = "LlmError";
  }
}
export class LlmUnavailableError extends LlmError {
  constructor() {
    super("Claude is not configured (set ANTHROPIC_API_KEY)", "unavailable");
    this.name = "LlmUnavailableError";
  }
}
export class LlmRefusalError extends LlmError {
  constructor(
    public category: string | null,
    public explanation: string | null,
  ) {
    super(`Claude declined the request${category ? ` (${category})` : ""}${explanation ? `: ${explanation}` : ""}`, "refusal");
    this.name = "LlmRefusalError";
  }
}
export class LlmTruncatedError extends LlmError {
  constructor(maxTokens: number) {
    super(`Claude's answer hit the ${maxTokens}-token limit before it was complete`, "max_tokens");
    this.name = "LlmTruncatedError";
  }
}
export class LlmOutputError extends LlmError {
  constructor(message: string) {
    super(message, "invalid_output");
    this.name = "LlmOutputError";
  }
}

const g = globalThis as unknown as { __everreelAnthropic?: Anthropic };

export function llmAvailable(): boolean {
  return Boolean(env.ANTHROPIC_API_KEY?.trim());
}

/** Lazily-constructed shared client (throws LlmUnavailableError without a key). */
export function anthropic(): Anthropic {
  if (!llmAvailable()) throw new LlmUnavailableError();
  if (!g.__everreelAnthropic) {
    g.__everreelAnthropic = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 3, timeout: 15 * 60_000 });
  }
  return g.__everreelAnthropic;
}

export interface ImagePart {
  data: Buffer;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  /** Optional caption placed right before the image ("Character sheet: Mira"). */
  label?: string;
}

function userContent(prompt: string, images: ImagePart[] | undefined): BetaContentBlockParam[] {
  const content: BetaContentBlockParam[] = [];
  for (const img of images ?? []) {
    if (img.label) content.push({ type: "text", text: img.label });
    content.push({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data.toString("base64") } });
  }
  content.push({ type: "text", text: prompt });
  return content;
}

function textOf(message: BetaMessage): string {
  return message.content
    .filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
    .map((b) => b.text)
    .join("");
}

function checkStop(message: BetaMessage, maxTokens: number): void {
  if (message.stop_reason === "refusal") {
    throw new LlmRefusalError(message.stop_details?.category ?? null, message.stop_details?.explanation ?? null);
  }
  if (message.stop_reason === "max_tokens") throw new LlmTruncatedError(maxTokens);
}

async function send(params: MessageCreateParamsNonStreaming, signal?: AbortSignal): Promise<BetaMessage> {
  const client = anthropic();
  try {
    if (params.max_tokens > STREAM_THRESHOLD_TOKENS) {
      const stream = client.beta.messages.stream(params, { signal });
      return await stream.finalMessage();
    }
    return await client.beta.messages.create(params, { signal });
  } catch (err) {
    if (err instanceof Anthropic.APIUserAbortError || signal?.aborted) throw new LlmError("Claude request aborted", "aborted");
    if (err instanceof Anthropic.APIError) {
      throw new LlmError(`Claude API error${err.status ? ` ${err.status}` : ""}: ${err.message}`, "api_error");
    }
    throw err;
  }
}

/** One structured-output call (beta messages + zod output format), with refusal handling. */
export async function generateStructured<T>(args: {
  system: string;
  prompt: string;
  schema: ZodType<T>;
  images?: ImagePart[];
  effort?: Effort;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Claude model override (defaults to env.DIRECTOR_MODEL). */
  model?: string;
}): Promise<T> {
  const maxTokens = args.maxTokens ?? DEFAULT_MAX_TOKENS;
  const format = betaZodOutputFormat(args.schema as ZodType<T>);
  const messages: BetaMessageParam[] = [{ role: "user", content: userContent(args.prompt, args.images) }];
  const base = {
    model: args.model?.trim() || env.DIRECTOR_MODEL,
    max_tokens: maxTokens,
    system: args.system,
    betas: [FALLBACK_BETA],
    fallbacks: "default" as const,
    output_config: { effort: args.effort ?? "medium", format: { type: "json_schema" as const, schema: format.schema } },
  };

  // At most one corrective turn when the JSON violates a constraint the API-side schema
  // could not express (min/max bounds etc.).
  for (let attempt = 0; attempt < 2; attempt++) {
    const message = await send({ ...base, messages }, args.signal);
    checkStop(message, maxTokens);
    const raw = textOf(message).trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      if (attempt === 0) {
        messages.push({ role: "assistant", content: message.content }, { role: "user", content: "That was not valid JSON. Reply again with only the JSON object." });
        continue;
      }
      throw new LlmOutputError("Claude returned malformed JSON");
    }
    const result = args.schema.safeParse(parsed);
    if (result.success) return result.data;
    if (attempt === 0) {
      const issues = result.error.issues
        .slice(0, 12)
        .map((i) => `- ${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("\n");
      messages.push(
        { role: "assistant", content: message.content },
        { role: "user", content: `The JSON does not satisfy these constraints:\n${issues}\nReturn the complete corrected JSON object.` },
      );
      continue;
    }
    throw new LlmOutputError(`Claude's output failed validation: ${result.error.issues[0]?.message ?? "unknown"}`);
  }
  throw new LlmOutputError("Claude did not return a usable answer");
}

/** Plain-text call (no schema). */
export async function generateText(args: {
  system: string;
  prompt: string;
  images?: ImagePart[];
  effort?: Effort;
  maxTokens?: number;
  signal?: AbortSignal;
  model?: string;
}): Promise<string> {
  const maxTokens = args.maxTokens ?? 4_000;
  const message = await send(
    {
      model: args.model?.trim() || env.DIRECTOR_MODEL,
      max_tokens: maxTokens,
      system: args.system,
      betas: [FALLBACK_BETA],
      fallbacks: "default",
      output_config: { effort: args.effort ?? "medium" },
      messages: [{ role: "user", content: userContent(args.prompt, args.images) }],
    },
    args.signal,
  );
  checkStop(message, maxTokens);
  return textOf(message).trim();
}

const ENHANCE_SYSTEM = `You are a prompt engineer for generative image, video and audio models.
Rewrite the user's short idea into one rich, model-ready prompt in the same language.
Rules:
- Keep the user's subject, intent and any named details exactly; never add brands, real people or text overlays they did not ask for.
- Images: subject, composition / shot size, lens, lighting, palette, materials, mood, style. Video: also one primary action, one camera move, pacing over the clip. Audio: instrumentation / voice character / sound sources, tempo, mood.
- Concrete visual language instead of adjectives like "beautiful" or "amazing". No lists, no markdown, no quotes around the prompt.
- At most 120 words. Reply with the prompt only.`;

/** Rewrite a short user prompt into a rich model-ready prompt (falls back to the input). */
export async function enhancePrompt(prompt: string, ctx: { kind: string; modelName?: string; cameraMotion?: string; style?: string }): Promise<string> {
  const original = prompt.trim();
  if (!original || !llmAvailable()) return prompt;
  const hints = [
    `Task: ${ctx.kind}`,
    ctx.modelName ? `Target model: ${ctx.modelName}` : null,
    ctx.cameraMotion ? `Camera move to honor: ${ctx.cameraMotion}` : null,
    ctx.style ? `Visual style to honor: ${ctx.style}` : null,
  ]
    .filter(Boolean)
    .join("\n");
  try {
    const text = await generateText({ system: ENHANCE_SYSTEM, prompt: `${hints}\n\nUser idea:\n${original}`, effort: "low", maxTokens: 1_500 });
    const cleaned = text.replace(/^["'`]+|["'`]+$/g, "").trim();
    return cleaned.length >= 3 ? cleaned.slice(0, 8000) : prompt;
  } catch (err) {
    console.warn("[llm] enhancePrompt failed, keeping the original:", err instanceof Error ? err.message : err);
    return prompt;
  }
}
