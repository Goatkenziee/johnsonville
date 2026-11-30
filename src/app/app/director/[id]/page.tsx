import type { Metadata } from "next";
import { Studio } from "@/components/director/studio";

export const metadata: Metadata = { title: "Studio" };

export default async function StudioPage({ params }: PageProps<"/app/director/[id]">) {
  const { id } = await params;
  return <Studio id={id} />;
}
