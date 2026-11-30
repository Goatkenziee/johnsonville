import type { Metadata } from "next";
import { WatchPage } from "@/components/player/watch-page";

export const metadata: Metadata = { title: "Watch" };

export default async function Page({ params }: PageProps<"/watch/[id]">) {
  const { id } = await params;
  return <WatchPage id={id} />;
}
