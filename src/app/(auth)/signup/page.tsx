import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/server/auth/session";
import { AuthForm } from "@/components/marketing/auth-form";
import { safeNext, socialProviders } from "../_social";

export const metadata: Metadata = { title: "Create account" };

export default async function Page({ searchParams }: PageProps<"/signup">) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (await getSessionUser().catch(() => null)) redirect(next);
  return <AuthForm mode="signup" next={next} social={socialProviders()} />;
}
