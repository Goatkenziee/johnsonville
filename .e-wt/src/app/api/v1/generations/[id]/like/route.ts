import { json, route } from "@/server/http";
import { setLike } from "@/server/generation/manage";

type Params = { id: string };

/** POST /api/v1/generations/:id/like -> {liked: true, likesCount} */
export const POST = route<Params>(async (_req, { params, principal }) => {
  return json(await setLike(params.id, principal.user.id, true));
});

/** DELETE /api/v1/generations/:id/like -> {liked: false, likesCount} */
export const DELETE = route<Params>(async (_req, { params, principal }) => {
  return json(await setLike(params.id, principal.user.id, false));
});
