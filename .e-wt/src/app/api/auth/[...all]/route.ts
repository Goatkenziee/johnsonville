import { toNextJsHandler } from "better-auth/next-js";
import { boot } from "@/server/boot";
import { getAuth } from "@/server/auth";

/** Better Auth endpoints (sign up / in / out, OAuth callbacks, session, admin plugin). */
async function handle(req: Request): Promise<Response> {
  await boot();
  const { GET: get, POST: post } = toNextJsHandler(getAuth());
  return req.method === "GET" ? get(req) : post(req);
}

export const GET = handle;
export const POST = handle;
