import type { Metadata } from "next";
import { IntegrationsHub } from "@/components/integrations/hub";

export const metadata: Metadata = { title: "Integrations" };

export default function IntegrationsPage() {
  return <IntegrationsHub />;
}
