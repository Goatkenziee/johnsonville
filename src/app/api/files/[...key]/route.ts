import { boot } from "@/server/boot";
import { keyFromSegments, serveSignedFile } from "@/server/assets/files";

type Ctx = { params: Promise<{ key: string[] }> };

/**
 * GET/HEAD /api/files/<key>?exp=&sig= — signed blob URLs for local storage, and for S3 when
 * S3_SERVE_VIA_APP is set (otherwise S3 hands out presigned URLs). The HMAC in `sig` is the authorization: no session
 * needed, so <img>/<video> tags and providers can fetch it.
 */
async function handle(req: Request, ctx: Ctx): Promise<Response> {
  try {
    await boot();
    const { key } = await ctx.params;
    return await serveSignedFile(req, keyFromSegments(key));
  } catch (err) {
    console.error("[files] failed", err);
    return new Response("Internal error", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
}

export const GET = handle;
export const HEAD = handle;
