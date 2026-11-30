import { Suspense } from "react";
import type { Metadata } from "next";
import { VoicesTool } from "@/components/tools/voices-tool";

export const metadata: Metadata = { title: "Lip sync and voices" };

export default function VoicesPage() {
  return (
    <Suspense>
      <VoicesTool />
    </Suspense>
  );
}
