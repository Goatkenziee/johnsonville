import type { Metadata } from "next";
import { TemplateRunner } from "@/components/tools/templates-view";

export const metadata: Metadata = { title: "Template" };

export default async function TemplatePage({ params }: PageProps<"/app/templates/[slug]">) {
  const { slug } = await params;
  return <TemplateRunner slug={slug} />;
}
