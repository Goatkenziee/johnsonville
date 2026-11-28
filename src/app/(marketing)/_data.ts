import "server-only";
import { boot } from "@/server/boot";
import { listPublicGenerations } from "@/server/generation";
import type { GenerationDTO } from "@/lib/api/types";

/** Public showcase items for first paint. Never throws: an empty list means "show the product instead". */
export async function getShowcase(limit = 40, modality?: "image" | "video"): Promise<GenerationDTO[]> {
  try {
    await boot();
    const page = await listPublicGenerations({ limit, modality });
    return page.items.filter((g) => g.outputs.some((o) => o.kind === "image" || o.kind === "video"));
  } catch {
    return [];
  }
}
