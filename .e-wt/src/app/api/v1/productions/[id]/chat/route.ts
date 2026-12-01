import { json, parseBody, route } from "@/server/http";
import { chatInputSchema, startDirectorChat } from "@/server/director/chat";
import type { DirectorChatAcceptedDTO } from "@/lib/api/types";

type Params = { id: string };

/**
 * POST /api/v1/productions/:id/chat {message, assetIds?, modelId?} — talk to the Director.
 * 202 {messageId, jobId}: the reply, live action chips and any new media arrive as
 * production messages (SSE `production.message`; GET /productions/:id/messages).
 */
export const POST = route<Params>(async (req, { params, principal }) => {
  const body = await parseBody(req, chatInputSchema);
  const out = await startDirectorChat(params.id, principal.user.id, body);
  return json(out satisfies DirectorChatAcceptedDTO, { status: 202 });
});
