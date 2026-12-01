import { Suspense } from "react";
import type { Metadata } from "next";
import { StoryboardsTool } from "@/components/tools/storyboards-tool";

export const metadata: Metadata = { title: "Storyboards" };

export default function StoryboardsPage() {
  return (
    <Suspense>
      <StoryboardsTool />
    </Suspense>
  );
}
