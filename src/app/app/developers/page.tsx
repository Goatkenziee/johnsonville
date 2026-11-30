import type { Metadata } from "next";
import { DevelopersView } from "@/components/account/developers-view";

export const metadata: Metadata = { title: "Developers" };

export default function DevelopersPage() {
  return <DevelopersView />;
}
