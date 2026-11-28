import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth, toSessionUser, type SessionUser } from "./index";

/** Current user in server components / route handlers / server actions (cookie session). */
export async function getSessionUser(): Promise<SessionUser | null> {
  const s = await getAuth().api.getSession({ headers: await headers() });
  return s?.user ? toSessionUser(s.user as never) : null;
}

/** For pages: redirect to /login when signed out. */
export async function requireUser(returnTo?: string): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) redirect(returnTo ? `/login?next=${encodeURIComponent(returnTo)}` : "/login");
  return u;
}

export async function requireAdmin(): Promise<SessionUser> {
  const u = await requireUser("/admin");
  if (u.role !== "admin") redirect("/app");
  return u;
}

