/**
 * Job handler: `director.chat` — the Director's reply to a chat message (tools + reply).
 * Re-entrant: long tools return `wait` and resume from the persisted transcript / tool state.
 */
import { defineJob } from "@/server/jobs/registry";
import { CHAT_JOB, runDirectorChatJob, type ChatJobPayload } from "@/server/director/chat";
import { addMessage, loadProduction } from "@/server/director/store";

defineJob<ChatJobPayload>({
  type: CHAT_JOB,
  handler: runDirectorChatJob,
  timeoutMs: 15 * 60_000,
  retryDelayMs: (a) => Math.min(5_000 * 2 ** (a - 1), 60_000),
  onFinalFailure: async (ctx, error) => {
    const prod = await loadProduction(ctx.payload.productionId);
    if (prod) await addMessage(prod, { kind: "chat", content: `Sorry — I couldn't finish that (${error.slice(0, 300)}). Your production is unaffected; please try again.`, data: { replyTo: ctx.payload.messageId, error: true } });
  },
});
