import "server-only";
import { ZodError, type ZodType } from "zod";
import { boot } from "@/server/boot";
import { authenticateRequest, type RequestPrincipal } from "@/server/auth";
import { InsufficientCreditsError } from "@/server/credits";

/**
 * Shared helpers for every route handler under src/app/api. Usage:
 *
 *   export const POST = route(async (req, { principal, params }) => {
 *     const body = await parseBody(req, createGenerationSchema);
 *     return json(await createGeneration(principal.user.id, body), { status: 201 });
 *   });
 *
 * Errors: throw HttpError(status, message) for expected failures. ZodError -> 400,
 * InsufficientCreditsError -> 402, anything else -> 500 (logged).
 */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const notFound = (what = "Resource") => new HttpError(404, `${what} not found`, "not_found");
export const forbidden = (msg = "You don't have access to this resource") => new HttpError(403, msg, "forbidden");
export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, "bad_request", details);

export function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", ...(init.headers ?? {}) },
  });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) {
    return json({ error: { code: err.code ?? "error", message: err.message, details: err.details } }, { status: err.status });
  }
  if (err instanceof ZodError) {
    return json(
      { error: { code: "validation_error", message: "Invalid request", details: err.issues } },
      { status: 400 },
    );
  }
  if (err instanceof InsufficientCreditsError) {
    return json(
      {
        error: {
          code: "insufficient_credits",
          message: err.message,
          details: { required: err.required, balance: err.balance },
        },
      },
      { status: 402 },
    );
  }
  console.error("[api] unhandled error", err);
  return json({ error: { code: "internal_error", message: "Something went wrong on our side" } }, { status: 500 });
}

export async function parseBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  let data: unknown;
  try {
    data = await req.json();
  } catch {
    throw badRequest("Request body must be valid JSON");
  }
  return schema.parse(data);
}

export function parseQuery<T>(req: Request, schema: ZodType<T>): T {
  const url = new URL(req.url);
  return schema.parse(Object.fromEntries(url.searchParams.entries()));
}

type Params = Record<string, string | string[]>;

export interface RouteContext<P extends Params = Params> {
  params: P;
  principal: RequestPrincipal;
}

export interface PublicRouteContext<P extends Params = Params> {
  params: P;
  principal: RequestPrincipal | null;
}

/** Authenticated route (session cookie or `Authorization: Bearer evr_...` API key). */
export function route<P extends Params = Params>(
  handler: (req: Request, ctx: RouteContext<P>) => Promise<Response>,
  opts: { admin?: boolean } = {},
) {
  return async (req: Request, ctx: { params: Promise<P> }): Promise<Response> => {
    try {
      await boot();
      const principal = await authenticateRequest(req);
      if (!principal) throw new HttpError(401, "Sign in or provide an API key", "unauthorized");
      if (opts.admin && principal.user.role !== "admin") throw forbidden("Admins only");
      return await handler(req, { params: await ctx.params, principal });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

/** Route where auth is optional (public feeds, shared productions). */
export function publicRoute<P extends Params = Params>(
  handler: (req: Request, ctx: PublicRouteContext<P>) => Promise<Response>,
) {
  return async (req: Request, ctx: { params: Promise<P> }): Promise<Response> => {
    try {
      await boot();
      const principal = await authenticateRequest(req).catch(() => null);
      return await handler(req, { params: await ctx.params, principal });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

/** Pagination helper: ?cursor=<iso date>&limit=n */
export function pageParams(req: Request, max = 100): { limit: number; cursor: Date | null } {
  const url = new URL(req.url);
  const limit = Math.min(max, Math.max(1, Number(url.searchParams.get("limit") ?? 30) || 30));
  const c = url.searchParams.get("cursor");
  const cursor = c ? new Date(c) : null;
  return { limit, cursor: cursor && !Number.isNaN(cursor.getTime()) ? cursor : null };
}
