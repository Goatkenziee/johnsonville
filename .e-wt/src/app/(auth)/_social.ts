import "server-only";
import { env } from "@/server/env";

/** Which social sign-in buttons to show (only providers with credentials configured). */
export function socialProviders() {
  return {
    google: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    github: !!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
  };
}

/** Only same-site paths are allowed as a post-auth destination. */
export function safeNext(raw: string | string[] | undefined): string {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (!v || !v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) return "/app";
  return v;
}
