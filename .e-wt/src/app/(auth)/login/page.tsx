import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { AuthForm } from "@/components/marketing/auth-form";
import { safeNext, socialProviders } from "../_social";

export const metadata: Metadata = { title: "Sign in" };

export default async function Page({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (await getSessionUser().catch(() => null)) redirect(next);
  return <AuthForm mode="login" next={next} social={socialProviders()} />;
}
