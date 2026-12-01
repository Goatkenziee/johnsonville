import { Suspense } from "react";
import type { Metadata } from "next";
import { EnhanceTool } from "@/components/tools/enhance-tool";

export const metadata: Metadata = { title: "Upscale and edit" };

export default function EnhancePage() {
  return (
    <Suspense>
      <EnhanceTool />
    </Suspense>
  );
}
