import type { Metadata } from "next";
import { requireUser } from "@/server/auth/session";
import { HomeView } from "@/components/shell/home";

export const metadata: Metadata = { title: "Home" };

export default async function AppHomePage() {
  const u = await requireUser("/app");
  const firstName = (u.name || "").trim().split(/\s+/)[0] || "there";
  return <HomeView firstName={firstName} />;
}
