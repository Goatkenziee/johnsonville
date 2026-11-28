import "server-only";
/**
 * CONTRACT (owner: WP4 director). Claude access for the whole app. When
 * ANTHROPIC_API_KEY is unset, `llmAvailable()` is false and callers use their
 * deterministic fallbacks (mock planner etc.).
 */
import type { ZodType } from "zod";
import { notImplemented } from "@/server/notimpl";

export function llmAvailable(): boolean {
  return notImplemented("llmAvailable");
}
export interface ImagePart {
  data: Buffer;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
}
/** One structured-output call (messages.parse + zodOutputFormat), with refusal handling. */
export async function generateStructured<T>(_args: {
  system: string;
  prompt: string;
  schema: ZodType<T>;
  images?: ImagePart[];
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<T> {
  return notImplemented("generateStructured");
}
/** Rewrite a short user prompt into a rich model-ready prompt (falls back to the input). */
export async function enhancePrompt(_prompt: string, _ctx: { kind: string; modelName?: string; cameraMotion?: string; style?: string }): Promise<string> {
  return notImplemented("enhancePrompt");
}
