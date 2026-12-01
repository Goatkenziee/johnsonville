import type { Metadata } from "next";
import { ProductionsList } from "@/components/director/productions-list";

export const metadata: Metadata = { title: "Productions" };

export default function DirectorPage() {
  return <ProductionsList />;
}
