import { env } from "@/server/env";
import { errorResponse } from "@/server/http";
import { buildOpenApiDocument } from "./spec";

let cached: { url: string; body: string } | null = null;

/** GET /api/v1/openapi — public OpenAPI 3.1 document for the REST API (CORS-enabled for API explorers). */
export async function GET(): Promise<Response> {
  try {
    const url = `${env.APP_URL.replace(/\/$/, "")}/api/v1`;
    if (!cached || cached.url !== url) cached = { url, body: JSON.stringify(buildOpenApiDocument(url)) };
    return new Response(cached.body, {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "public, max-age=300",
        "access-control-allow-origin": "*",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS" } });
}
