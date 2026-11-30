import type { Metadata } from "next";
import { CharactersView } from "@/components/tools/characters-view";

export const metadata: Metadata = { title: "Characters" };

export default function CharactersPage() {
  return <CharactersView />;
}
