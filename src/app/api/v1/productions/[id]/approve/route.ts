import { z } from "zod";
import { json, parseBody, route } from "@/server/http";
import { approveCheckpoint } from "@/server/director";

const bodySchema = z.object({
  checkpoint: z.enum(["bible", "storyboard", "cut"]),
  /** bible: Partial<StoryBible>; storyboard: { shots: [{ id|key, keyframePrompt?, videoPrompt?, durationSec?, action?, remove? }] } */
  edits: z.unknown().optional(),
});

/** POST /api/v1/productions/:id/approve {checkpoint, edits?} */
export const POST = route<{ id: string }>(async (req, { params, principal }) => {
  const body = await parseBody(req, bodySchema);
  await approveCheckpoint(params.id, principal.user.id, body.checkpoint, body.edits);
  return json({ ok: true });
});
