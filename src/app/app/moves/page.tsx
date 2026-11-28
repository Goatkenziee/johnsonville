import type { Metadata } from "next";
import { MovesLibrary } from "@/components/presets/moves-library";

export const metadata: Metadata = { title: "Moves and effects" };

export default async function MovesPage({ searchParams }: PageProps<"/app/moves">) {
  const sp = await searchParams;
  return <MovesLibrary initialTab={sp.tab === "effects" || sp.tab === "effect" ? "effect" : "camera"} />;
}
