import { Suspense } from "react";
import type { Metadata } from "next";
import { CreatePage } from "@/components/create/create-page";

export const metadata: Metadata = { title: "Image" };

export default function ImagePage() {
  return (
    <Suspense>
      <CreatePage modality="image" />
    </Suspense>
  );
}
