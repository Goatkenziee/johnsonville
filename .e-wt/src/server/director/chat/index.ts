import "server-only";
/**
 * Talk-to-the-Director chat. The user watches the movie being built and types what to
 * change ("darker music", "cut scene 2 shorter", "make it anime", "Nano Banana poster",
 * "add a scene where…"); the Director does it with tools and replies in plain words.
 *
 * Runs as the re-entrant `director.chat` job:
 *  - with Claude: a manual tool-use loop on the beta Messages API (adaptive thinking,
 *    effort "medium", server-side refusal fallback, ≤ 12 tool iterations). The transcript
 *    lives in the job state, so long tools (generations, reshoots, re-renders) return
 *    `wait` and the job resumes exactly where it left off without holding a worker slot.
 *  - without Claude: a deterministic intent parser (./offline.ts) mapping the request to the
 *    same tools, with a plain-words reply.
 * Every tool call is a live "action chip" message (role director, kind action,
 * data {tool, status running|done|failed, assetIds, episodeIndex}).
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { and, asc, eq, inArray, lt, sql } from "drizzle-orm";
import type { BetaContentBlock, BetaMessage, BetaMessageParam, BetaTool, BetaToolResultBlockParam, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import { db } from "@/server/db";
import { assets, jobs, productionMessages, type ProductionRow } from "@/server/db/schema";
import { InsufficientCreditsError } from "@/server/credits";
import { env } from "@/server/env";
import { publish } from "@/server/events/bus";
import { HttpError, badRequest, notFound } from "@/server/http";
import { enqueue, type JobContext, type JobOutcome } from "@/server/jobs";
import { FALLBACK_BETA, LlmError, anthropic, llmAvailable } from "@/server/llm";
import { getModel } from "@/lib/models";
import { BRAND } from "@/lib/brand";
import { BudgetExceededError } from "../gen";
import { addMessage, loadProduction } from "../store";
import { productionContext } from "./context";
import { parseIntents, type PlannedCall } from "./offline";
import { CHAT_TOOLS, getChatTool } from "./tools";
import { CHAT_JOB, type ChatJobPayload, type ToolEnv, type ToolResult } from "./types";

export { CHAT_JOB, type ChatJobPayload } from "./types";
export { parseIntents } from "./offline";

const MAX_ITERATIONS = 12;
const MAX_TOKENS = 8_000;
/** A tool that keeps waiting longer than this is reported as timed out. */
const TOOL_DEADLINE_MS = 45 * 60_000;

export const chatInputSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  assetIds: z.array(z.string()).max(8).optional(),
  modelId: z.string().max(100).optional(),
});
export type ChatInput = z.infer<typeof chatInputSchema>;

interface PendingCall {
  id: string;
  name: string;
  input: unknown;
  /** Action-chip message id. */
  msgId: string | null;
  startedAt: number;
  st: Record<string, unknown>;
  result?: ToolResult;
}

interface ChatState {
  mode?: "llm" | "offline";
  transcript?: BetaMessageParam[];
  iterations?: number;
  calls?: PendingCall[];
  /** Offline: the reply is composed after the planned calls finish. */
  offline?: boolean;
  [k: string]: unknown;
}

type MessageRow = typeof productionMessages.$inferSelect;

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/**
 * Post a user chat message and start the Director's reply (POST /productions/:id/chat).
 * Returns the stored message id and the chat job id.
 */
export async function startDirectorChat(productionId: string, userId: string, input: ChatInput): Promise<{ messageId: string; jobId: string }> {
  const parsed = chatInputSchema.parse(input);
  const prod = await loadProduction(productionId);
  if (!prod || prod.userId !== userId) throw notFound("Production");
  const assetIds = [...new Set(parsed.assetIds ?? [])];
  if (assetIds.length) {
    const rows = await db.select({ id: assets.id, userId: assets.userId, isPublic: assets.isPublic }).from(assets).where(inArray(assets.id, assetIds));
    for (const id of assetIds) {
      const a = rows.find((r) => r.id === id);
      if (!a || (a.userId !== null && a.userId !== userId && !a.isPublic)) throw new HttpError(404, `Attachment ${id} not found`, "input_not_found");
    }
  }
  if (parsed.modelId && !getModel(parsed.modelId)) throw badRequest(`Unknown model "${parsed.modelId}"`);
  const row = await addMessage(prod, { role: "user", kind: "chat", content: parsed.message, data: { chat: true, ...(assetIds.length ? { assetIds } : {}), ...(parsed.modelId ? { modelId: parsed.modelId } : {}) } });
  const job = await runDirectorChat(productionId, userId, row.id);
  return { messageId: row.id, jobId: job.id };
}

/** Enqueue the Director's reply to an existing user chat message (the `director.chat` job). */
export async function runDirectorChat(productionId: string, userId: string, messageId: string) {
  return enqueue(CHAT_JOB, { productionId, messageId } satisfies ChatJobPayload, {
    userId,
    refType: "production",
    refId: productionId,
    dedupeKey: `chat:${messageId}`,
    maxAttempts: 2,
    priority: 2,
  });
}

// ---------------------------------------------------------------------------
// Messages / chips
// ---------------------------------------------------------------------------

async function updateChip(prod: Pick<ProductionRow, "id" | "userId">, msgId: string | null, content: string, data: Record<string, unknown>): Promise<void> {
  if (!msgId) return;
  await db
    .update(productionMessages)
    .set({ content: content.slice(0, 8000), data })
    .where(eq(productionMessages.id, msgId));
  publish({ type: "production.message", userId: prod.userId, id: prod.id, data: { messageId: msgId, kind: "action", role: "director", updated: true } });
}

function fundingHint(err: unknown): string | null {
  if (err instanceof InsufficientCreditsError) return `Not enough credits for that (${err.required} needed, ${err.balance} available). Top up in Billing and ask me again.`;
  if (err instanceof BudgetExceededError) return `That would go over this production's budget (${err.spent} of ${err.budget} credits used). Raise the budget in settings and ask me again.`;
  return null;
}

/** Run one step of a tool call; returns a wait delay or null when finished (result set). */
async function stepCall(job: JobContext<ChatJobPayload>, prod: ProductionRow, call: PendingCall, request: ToolEnv["request"]): Promise<number | null> {
  const tool = getChatTool(call.name);
  const chipBase = { tool: call.name, toolCallId: call.id, replyTo: job.payload.messageId };
  if (!tool) {
    call.result = { ok: false, summary: `Unknown tool "${call.name}".` };
    return null;
  }
  const parsed = tool.schema.safeParse(call.input);
  if (!parsed.success) {
    call.result = { ok: false, summary: `Invalid input for ${call.name}: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(root)"} ${i.message}`).join("; ")}` };
    return null;
  }
  if (!call.msgId) {
    const label = tool.label(parsed.data, prod);
    const row = await addMessage(prod, { kind: "action", content: label, data: { ...chipBase, status: "running" } });
    call.msgId = row.id;
    call.startedAt = Date.now();
    await job.saveState(job.state);
  }
  const envObj: ToolEnv = { job, prod, userId: prod.userId, messageId: job.payload.messageId, callId: call.id, request };
  let result: ToolResult;
  try {
    const step = await tool.run(envObj, parsed.data, call.st);
    if ("wait" in step) {
      if (Date.now() - call.startedAt > TOOL_DEADLINE_MS) result = { ok: false, summary: "This is taking unusually long; it will keep going in the background and show up when done." };
      else return step.wait;
    } else result = step.done;
  } catch (err) {
    if (job.signal.aborted) throw err;
    const hint = fundingHint(err);
    const message = hint ?? (err instanceof HttpError || err instanceof LlmError ? err.message : `Something went wrong: ${err instanceof Error ? err.message : String(err)}`);
    if (!hint && !(err instanceof HttpError)) job.log(`chat tool ${call.name} failed`, err instanceof Error ? err.stack : err);
    result = { ok: false, summary: message, data: hint ? { reason: err instanceof BudgetExceededError ? "budget" : "credits", topUp: "/app/billing" } : undefined };
  }
  call.result = result;
  const assetIds = result.assetIds ?? [];
  await updateChip(prod, call.msgId, result.summary, {
    ...chipBase,
    status: result.ok ? "done" : "failed",
    ...(assetIds.length ? { assetIds } : {}),
    ...(result.episodeIndex !== undefined && result.episodeIndex !== null ? { episodeIndex: result.episodeIndex } : {}),
  });
  return null;
}

/** Advance every pending call; returns the shortest wait, or null once all have results. */
async function advanceCalls(job: JobContext<ChatJobPayload>, prod: ProductionRow, calls: PendingCall[], request: ToolEnv["request"]): Promise<number | null> {
  let wait: number | null = null;
  // Sequential: later calls may depend on earlier ones (e.g. style change, then a scene).
  for (const call of calls) {
    if (call.result) continue;
    const w = await stepCall(job, prod, call, request);
    if (w !== null) {
      wait = wait === null ? w : Math.min(wait, w);
      break;
    }
  }
  return wait;
}

// ---------------------------------------------------------------------------
// Claude loop
// ---------------------------------------------------------------------------

const SYSTEM = `You are the Director inside ${BRAND.name}, an AI film studio. The user is watching their movie or series being built on screen (episodes fill up as shots are filmed, cut and published) and talks to you to change it.

How you work:
- Make every change with your tools; never claim a change you did not make. Use several tools in one turn when the request has several parts.
- "Episode N" and "shot N" are 1-based. edit_episode shot numbers are positions in the CURRENT CUT; regenerate_shot numbers are script order (prefer shot keys when you know them).
- Default to the episode on screen (omit episodeNumber) unless the user names one.
- The user can ask for any model in the catalog by name; call list_models to find exact ids when unsure. For images default to nano-banana-pro.
- Music changes -> change_music; pacing / trims / grade / captions / reorder -> edit_episode; reshoot -> regenerate_shot; new material -> add_scene or generate_video with insert; look changes -> set_series_options styleId; story direction -> steer_story.
- Changes to a published episode re-render it as a director's cut automatically; changes for the future go into the next episode.
- If a tool fails, tell the user plainly what happened and what they can do (e.g. top up credits). If something is impossible, say so and offer the closest alternative.
- Reply in 1-3 short, warm sentences in the user's language: what you changed and what happens next. No markdown headings, no lists unless asked.`;

/** Tool definitions sent to Claude (JSON Schema from the zod schemas). */
export function chatToolDefinitions(): BetaTool[] {
  return CHAT_TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    // Inputs are validated with the zod schema before a tool runs (errors go back to Claude as
    // tool errors), so `strict` grammar mode is not needed and its schema-size limits don't apply.
    input_schema: transformJSONSchema(z.toJSONSchema(t.schema, { io: "input", reused: "ref" }) as Record<string, unknown>) as BetaTool["input_schema"],
  }));
}

async function callClaude(prod: ProductionRow, transcript: BetaMessageParam[], signal: AbortSignal): Promise<BetaMessage> {
  const params: MessageCreateParamsNonStreaming = {
    model: prod.settings.models.llm?.trim() || env.DIRECTOR_MODEL,
    max_tokens: MAX_TOKENS,
    system: SYSTEM,
    betas: [FALLBACK_BETA],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    tools: chatToolDefinitions(),
    messages: transcript,
  };
  try {
    return await anthropic().beta.messages.create(params, { signal });
  } catch (err) {
    if (err instanceof Anthropic.APIUserAbortError || signal.aborted) throw new LlmError("Claude request aborted", "aborted");
    if (err instanceof Anthropic.APIError) throw new LlmError(`Claude API error${err.status ? ` ${err.status}` : ""}: ${err.message}`, "api_error");
    throw err;
  }
}

function textOf(content: BetaContentBlock[]): string {
  return content
    .filter((b): b is Extract<BetaContentBlock, { type: "text" }> => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}

async function firstTurn(prod: ProductionRow, msg: MessageRow): Promise<BetaMessageParam> {
  const data = (msg.data ?? {}) as { assetIds?: string[]; modelId?: string };
  const context = await productionContext(prod, { includeChat: true });
  const attach = data.assetIds?.length ? `\nAttached asset ids (usable as references / start frames): ${data.assetIds.join(", ")}` : "";
  const model = data.modelId ? `\nModel picked in the composer: ${data.modelId} (${getModel(data.modelId)?.name ?? "unknown"}) — use it for this request when it fits.` : "";
  return { role: "user", content: `<production_state>\n${context}\n</production_state>${attach}${model}\n\nUser: ${msg.content}` };
}

async function finish(prod: ProductionRow, payload: ChatJobPayload, text: string, extra: Record<string, unknown> = {}): Promise<JobOutcome> {
  const reply = text.trim() || "Done.";
  await addMessage(prod, { kind: "chat", content: reply, data: { replyTo: payload.messageId, ...extra } });
  return { status: "done", result: { replied: true } };
}

function composeOfflineReply(calls: PendingCall[]): string {
  const ok = calls.filter((c) => c.result?.ok);
  const bad = calls.filter((c) => c.result && !c.result.ok);
  const parts: string[] = [];
  if (ok.length) parts.push(ok.map((c) => c.result!.summary).join(" "));
  if (bad.length) parts.push(`${ok.length ? "But " : ""}${bad.map((c) => c.result!.summary).join(" ")}`);
  return parts.join(" ").trim() || "Done.";
}

// ---------------------------------------------------------------------------
// Job handler
// ---------------------------------------------------------------------------

/** One chat at a time per production, oldest first (edits must not interleave). */
async function earlierChatRunning(job: JobContext<ChatJobPayload>): Promise<boolean> {
  const rows = await db
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.type, CHAT_JOB), eq(jobs.refType, "production"), eq(jobs.refId, job.payload.productionId), inArray(jobs.status, ["queued", "running", "waiting"]), lt(jobs.createdAt, job.job.createdAt)))
    .orderBy(asc(jobs.createdAt))
    .limit(1);
  return rows.length > 0;
}

export async function runDirectorChatJob(job: JobContext<ChatJobPayload>): Promise<JobOutcome> {
  const prod = await loadProduction(job.payload.productionId);
  if (!prod) return { status: "done", result: { missing: true } };
  const [msg] = await db.select().from(productionMessages).where(eq(productionMessages.id, job.payload.messageId)).limit(1);
  if (!msg) return { status: "done", result: { missing: "message" } };
  const state = job.state as ChatState;
  if (!state.mode && (await earlierChatRunning(job))) return { status: "wait", delayMs: 2_000, state };

  const data = (msg.data ?? {}) as { assetIds?: string[]; modelId?: string };
  const request: ToolEnv["request"] = { text: msg.content, assetIds: data.assetIds ?? [], modelId: data.modelId ?? null };
  const wait = (ms: number): JobOutcome => ({ status: "wait", delayMs: ms, state: state as Record<string, unknown> });

  if (!state.mode) {
    state.mode = llmAvailable() ? "llm" : "offline";
    if (state.mode === "offline") state.calls = await planOffline(prod, msg.content, request);
  }

  // ---- Offline (deterministic) path ----
  if (state.mode === "offline") {
    const calls = (state.calls ??= []);
    const w = await advanceCalls(job, prod, calls, request);
    if (w !== null) return wait(w);
    return finish(prod, job.payload, composeOfflineReply(calls), { offline: true });
  }

  // ---- Claude tool loop ----
  try {
    if (!state.transcript) state.transcript = [await firstTurn(prod, msg)];
    for (;;) {
      if (state.calls?.length) {
        const w = await advanceCalls(job, prod, state.calls, request);
        if (w !== null) return wait(w);
        const results: BetaToolResultBlockParam[] = state.calls.map((c) => ({
          type: "tool_result",
          tool_use_id: c.id,
          content: JSON.stringify({ ok: c.result!.ok, summary: c.result!.summary, ...(c.result!.assetIds?.length ? { assetIds: c.result!.assetIds } : {}), ...(c.result!.data ?? {}) }).slice(0, 60_000),
          ...(c.result!.ok ? {} : { is_error: true }),
        }));
        state.transcript.push({ role: "user", content: results });
        state.calls = [];
        await job.saveState(state as Record<string, unknown>);
      }
      const iterations = state.iterations ?? 0;
      if (iterations >= MAX_ITERATIONS) {
        return finish(prod, job.payload, "I made the changes I could in this turn; tell me what to adjust next.", { truncated: true });
      }
      const fresh = (await loadProduction(prod.id)) ?? prod;
      const reply = await callClaude(fresh, state.transcript, job.signal);
      state.iterations = iterations + 1;
      if (reply.stop_reason === "refusal") {
        return finish(prod, job.payload, "I can't help with that request. Try describing the change differently.", { refusal: true });
      }
      if (reply.stop_reason === "max_tokens") {
        // A truncated tool_use input is unsafe to run: ask Claude to be briefer.
        state.transcript.push({ role: "assistant", content: reply.content }, { role: "user", content: "Your last reply was cut off. Do the next step with fewer, smaller tool calls." });
        await job.saveState(state as Record<string, unknown>);
        continue;
      }
      state.transcript.push({ role: "assistant", content: reply.content });
      const uses = reply.content.filter((b): b is Extract<BetaContentBlock, { type: "tool_use" }> => b.type === "tool_use");
      if (!uses.length) return finish(prod, job.payload, textOf(reply.content));
      state.calls = uses.map((u) => ({ id: u.id, name: u.name, input: u.input, msgId: null, startedAt: Date.now(), st: {} }));
      await job.saveState(state as Record<string, unknown>);
    }
  } catch (err) {
    if (job.signal.aborted) throw err;
    if (err instanceof LlmError && err.code !== "aborted" && (state.iterations ?? 0) <= 1 && !state.calls?.some((c) => c.msgId)) {
      // Claude unavailable for this turn: fall back to the deterministic parser.
      job.log("Claude unavailable for chat; using the offline parser", err.message);
      state.mode = "offline";
      state.calls = await planOffline(prod, msg.content, request);
      state.transcript = undefined;
      return wait(10);
    }
    if (err instanceof LlmError) return finish(prod, job.payload, `I hit a problem talking to the model (${err.message}). Your production is unaffected; please try again.`, { error: true });
    throw err;
  }
}

async function planOffline(prod: ProductionRow, text: string, request: ToolEnv["request"]): Promise<PendingCall[]> {
  // Episode defaults to the one on screen inside each tool (pickEpisode), so none is forced here.
  const planned: PlannedCall[] = parseIntents(text, {
    characters: (prod.bible?.characters ?? []).map((c) => ({ key: c.key, name: c.name })),
    modelId: request.modelId,
    assetIds: request.assetIds,
  });
  return planned.map((p, i) => ({ id: `off_${i}_${p.name}`, name: p.name, input: p.input, msgId: null, startedAt: Date.now(), st: {} }));
}

/** Messages that belong to one chat turn (the user message, chips, reply) — used by tests / UI. */
export async function chatTurnMessages(productionId: string, messageId: string): Promise<MessageRow[]> {
  return db
    .select()
    .from(productionMessages)
    .where(and(eq(productionMessages.productionId, productionId), sql`(${productionMessages.id} = ${messageId} OR ${productionMessages.data}->>'replyTo' = ${messageId})`))
    .orderBy(asc(productionMessages.createdAt));
}
