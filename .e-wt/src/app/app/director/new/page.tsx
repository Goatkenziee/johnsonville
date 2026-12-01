import { Suspense } from "react";
import type { Metadata } from "next";
import { NewProduction } from "@/components/director/new-production";

export const metadata: Metadata = { title: "Start a film" };

export default function NewProductionPage() {
  return (
    <Suspense>
      <NewProduction />
    </Suspense>
  );
}
