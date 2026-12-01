/** Pure media helpers (isomorphic: safe in server and client components). */
import type { AssetDTO, GenerationDTO } from "@/lib/api/types";

/** The first image or video a generation produced. */
export function visualOutput(g: GenerationDTO): AssetDTO | null {
  return g.outputs.find((o) => o.kind === "video" || o.kind === "image") ?? null;
}

/** Still for a generation: thumbnail, poster or the image itself. */
export function stillOf(a: AssetDTO | null | undefined): string | null {
  if (!a) return null;
  if (a.kind === "image") return a.thumbnailUrl ?? a.url;
  return a.posterUrl ?? a.thumbnailUrl ?? null;
}

/** Width / height of a generation's picture (asset size, else requested aspect, else 16:9). */
export function ratioOf(g: GenerationDTO): number {
  const a = visualOutput(g);
  if (a?.width && a?.height) return a.width / a.height;
  const ar = g.params.aspectRatio;
  if (ar && ar.includes(":")) {
    const [w, h] = ar.split(":").map(Number);
    if (w > 0 && h > 0) return w / h;
  }
  return g.kind.includes("image") ? 1 : 16 / 9;
}
