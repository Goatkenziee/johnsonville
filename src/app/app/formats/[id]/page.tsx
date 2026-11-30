import type { Metadata } from "next";
import { FormatDetail } from "@/components/formats/format-detail";

export const metadata: Metadata = { title: "Format" };

export default async function FormatPage({ params }: PageProps<"/app/formats/[id]">) {
  const { id } = await params;
  return <FormatDetail id={decodeURIComponent(id)} />;
}
