import type { Metadata } from "next";
import { TemplatesGallery } from "@/components/tools/templates-view";

export const metadata: Metadata = { title: "Templates" };

export default function TemplatesPage() {
  return <TemplatesGallery />;
}
