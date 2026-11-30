import type { Metadata } from "next";
import { requireUser } from "@/server/auth/session";
import { Dashboard } from "@/components/dashboard/dashboard";

export const metadata: Metadata = { title: "Home" };

export default async function AppHomePage() {
  const u = await requireUser("/app");
  const firstName = (u.name || "").trim().split(/\s+/)[0] || "there";
  return <Dashboard firstName={firstName} />;
}
