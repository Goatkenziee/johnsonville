import type { Metadata } from "next";
import { EmbedPage } from "@/components/player/embed-page";

export const metadata: Metadata = { title: "Channel", robots: { index: false } };

/**
 * Chromeless player for iframes. next.config.ts blocks framing everywhere else and sends
 * `frame-ancestors *` for `/embed/:path*`, so this route can be placed on any site.
 */
export default async function Page({ params }: PageProps<"/embed/[id]">) {
  const { id } = await params;
  return <EmbedPage id={id} />;
}
