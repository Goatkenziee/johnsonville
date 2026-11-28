import { Suspense } from "react";
import type { Metadata } from "next";
import { CreatePage } from "@/components/create/create-page";

export const metadata: Metadata = { title: "Video" };

export default function VideoPage() {
  return (
    <Suspense>
      <CreatePage modality="video" />
    </Suspense>
  );
}
