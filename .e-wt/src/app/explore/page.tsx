import type { Metadata } from "next";
import { getSessionUser } from "@/server/auth/session";
import { ShowcaseView } from "@/components/marketing/showcase";

export const metadata: Metadata = { title: "Showcase", description: "Images and videos made with every model in the studio. Open any take and recreate it." };

export default async function ExplorePage() {
  const user = await getSessionUser().catch(() => null);
  return <ShowcaseView signedIn={!!user} />;
}
