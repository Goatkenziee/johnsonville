import type { Metadata } from "next";
import { WatchPage } from "@/components/player/watch-page";
import { getWatchMeta } from "@/server/director";

/** Public films are titled by name, so shared links preview as "The Same Passenger | Cutprint". */
export async function generateMetadata({ params }: PageProps<"/watch/[id]">): Promise<Metadata> {
  const { id } = await params;
  const meta = await getWatchMeta(id).catch(() => null);
  if (!meta) return { title: "Watch" };
  const description = meta.logline ?? undefined;
  return {
    title: meta.title,
    description,
    openGraph: { title: meta.title, description, type: "video.other" },
    twitter: { card: "summary", title: meta.title, description },
  };
}

export default async function Page({ params }: PageProps<"/watch/[id]">) {
  const { id } = await params;
  return <WatchPage id={id} />;
}
