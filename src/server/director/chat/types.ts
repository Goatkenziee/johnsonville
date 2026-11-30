import "server-only";
/** Shared types for the Director chat agent (tools are re-entrant steps run by `director.chat`). */
import type { z } from "zod";
import type { ProductionRow } from "@/server/db/schema";
import type { JobContext } from "@/server/jobs";

export const CHAT_JOB = "director.chat";

export interface ChatJobPayload {
  productionId: string;
  messageId: string;
}

export interface ToolResult {
  ok: boolean;
  /** One plain sentence for the user / Claude ("New darker score is in; republishing episode 1."). */
  summary: string;
  /** Extra facts for Claude (ids, numbers). */
  data?: Record<string, unknown>;
  /** Assets to show inline in the chat (images, clips, renders). */
  assetIds?: string[];
  /** 0-based episode the action touched. */
  episodeIndex?: number | null;
}

/** One run of a tool: finished, or "call me again in `wait` ms" (generations / jobs pending). */
export type ToolStep = { done: ToolResult } | { wait: number };

export interface ToolEnv {
  job: JobContext<ChatJobPayload>;
  /** Fresh production row (reloaded every run). */
  prod: ProductionRow;
  userId: string;
  /** The user's chat message id. */
  messageId: string;
  /** Unique id of this tool call (stable across runs). */
  callId: string;
  request: { text: string; assetIds: string[]; modelId: string | null };
}

export interface ChatTool {
  name: string;
  description: string;
  schema: z.ZodType;
  /** Chip text while running ("Composing a darker score"). */
  label(input: unknown, prod: ProductionRow): string;
  run(env: ToolEnv, input: unknown, st: Record<string, unknown>): Promise<ToolStep>;
}

export function defineTool<S extends z.ZodType>(def: {
  name: string;
  description: string;
  schema: S;
  label: (input: z.output<S>, prod: ProductionRow) => string;
  run: (env: ToolEnv, input: z.output<S>, st: Record<string, unknown>) => Promise<ToolStep>;
}): ChatTool {
  return {
    name: def.name,
    description: def.description,
    schema: def.schema,
    label: (input, prod) => def.label(input as z.output<S>, prod),
    run: (env, input, st) => def.run(env, input as z.output<S>, st),
  };
}
