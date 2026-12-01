import type { Metadata } from "next";
import { TimelineEditor } from "@/components/editor/timeline-editor";

export const metadata: Metadata = { title: "Edit" };

export default async function EditPage({ params }: PageProps<"/app/edit/[timelineId]">) {
  const { timelineId } = await params;
  return <TimelineEditor timelineId={timelineId} />;
}
