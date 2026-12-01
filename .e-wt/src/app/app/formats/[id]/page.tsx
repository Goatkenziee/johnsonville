import type { Metadata } from "next";
import { FormatDetail } from "@/components/formats/format-detail";

export const metadata: Metadata = { title: "Format" };

export default async function FormatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <FormatDetail id={decodeURIComponent(id)} />;
}
