import type { Metadata } from "next";
import { EmbedPage } from "@/components/player/embed-page";

export const metadata: Metadata = { title: "Channel", robots: { index: false } };

/**
 * Chromeless player for iframes. If the app sets X-Frame-Options / frame-ancestors globally
 * (next.config headers), exclude `/embed/:path*` so this route can be framed on other sites.
 */
export default async function Page({ params }: PageProps<"/embed/[id]">) {
  const { id } = await params;
  return <EmbedPage id={id} />;
}
