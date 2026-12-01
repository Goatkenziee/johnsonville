import "server-only";
import { boot } from "@/server/boot";
import { listPublicGenerations } from "@/server/generation";
import { previewUrls } from "@/server/previews";
import { estimateCredits, listModels, type ModelDef } from "@/lib/models";
import { APPS, CAMERA_MOTIONS, EFFECTS } from "@/lib/presets";
import { STYLES } from "@/lib/director/styles";
import type { GenerationDTO } from "@/lib/api/types";
import type { LineupModel, LandingStats, ShowcaseMedia, StyleCard } from "@/components/marketing/types";
import { ratioOf, stillOf, visualOutput } from "@/components/marketing/media-utils";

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

/** Showcase items reduced to what the landing draws (keeps the client payload small). */
export function toShowcaseMedia(items: GenerationDTO[]): ShowcaseMedia[] {
  return items.flatMap((g) => {
    const out = visualOutput(g);
    if (!out) return [];
    return [{ id: g.id, kind: out.kind as "video" | "image", url: out.url, poster: stillOf(out), ratio: ratioOf(g), prompt: g.prompt ?? "", modelName: g.modelName }];
  });
}

const LINEUP_IDS = [
  "kling-4",
  "veo-3.1",
  "seedance-2.5",
  "higgsfield-cinema-studio-4",
  "runway-gen-4.5",
  "gemini-omni-flash",
  "wan-3.0-prime",
  "minimax-h3-max",
  "luma-ray-3.2",
  "ltx-2.5",
  "vidu-q4",
  "nano-banana-pro",
  "gpt-image-2",
  "flux-3",
  "elevenlabs-tts",
  "elevenlabs-music",
];

function badgeOf(m: ModelDef): string | null {
  if (m.tags.includes("new")) return "New";
  if (m.tags.includes("4k")) return "4K";
  if (m.tags.includes("fast")) return "Fast";
  if (m.tags.includes("pro")) return "Pro";
  return null;
}

/** Cheapest price line for a model, in plain words. */
export function priceLine(m: ModelDef): string {
  const kind = m.kinds[0];
  if (m.pricing.unit === "second") {
    const res = m.capabilities.resolutions?.includes("1080p") ? "1080p" : undefined;
    const per = estimateCredits(m, kind, { durationSec: 10, resolution: res }) / 10;
    return `${per < 10 ? per.toFixed(1).replace(/\.0$/, "") : Math.round(per)} credits a second`;
  }
  if (m.pricing.unit === "image") return `${Math.round(estimateCredits(m, kind, { numOutputs: 1 }))} credits an image`;
  if (m.pricing.unit === "1k_chars") return `${Math.round(m.pricing.credits)} credits per 1,000 characters`;
  if (m.pricing.unit === "minute") return `${Math.round(m.pricing.credits)} credits a minute`;
  return `${Math.round(m.pricing.credits)} credits a request`;
}

function bestAt(m: ModelDef): string {
  // First clause of the catalog description, which already says what the model is best at.
  const first = m.description.split(/(?<=[.;])\s/)[0] ?? m.description;
  return first.replace(/[.;]$/, "");
}

export function getLineup(showcase: GenerationDTO[]): LineupModel[] {
  const all = new Map(listModels().map((m) => [m.id, m]));
  return LINEUP_IDS.flatMap((id) => {
    const m = all.get(id);
    if (!m) return [];
    const example = showcase.find((g) => g.modelId === m.id && g.outputs.some((o) => o.kind === "video" || o.kind === "image"));
    const out = example?.outputs.find((o) => o.kind === "video" || o.kind === "image");
    return [
      {
        id: m.id,
        name: m.name,
        vendor: m.vendor,
        modality: m.modality,
        bestAt: bestAt(m),
        maxLength: m.capabilities.maxDurationSec ? `${m.capabilities.maxDurationSec >= 120 ? `${Math.round(m.capabilities.maxDurationSec / 60)} min` : `${m.capabilities.maxDurationSec} s`}` : null,
        nativeAudio: !!m.capabilities.nativeAudio,
        badge: badgeOf(m),
        price: priceLine(m),
        media: out ? { kind: out.kind as "video" | "image", url: out.url, poster: out.kind === "image" ? (out.thumbnailUrl ?? out.url) : (out.posterUrl ?? out.thumbnailUrl ?? null) } : null,
      },
    ];
  });
}

export async function getStyleCards(): Promise<StyleCard[]> {
  let urls = new Map<string, string>();
  try {
    await boot();
    urls = await previewUrls(STYLES.map((s) => `style:${s.id}`));
  } catch {
    // Previews are optional: cards fall back to a quiet frame.
  }
  return STYLES.map((s) => {
    const url = urls.get(`style:${s.id}`) ?? null;
    const isVideo = !!url && /\.(mp4|webm|mov)(\?|$)/i.test(url);
    return {
      id: s.id,
      name: s.name.replace(/\s+[—-]\s+.*$/, ""),
      description: s.description,
      vertical: s.aspectRatio === "9:16",
      mode: s.pipeline.mode,
      captions: s.pipeline.captions.enabled,
      narration: s.pipeline.narration.enabled,
      previewUrl: url,
      previewKind: url ? (isVideo ? "video" : "image") : null,
    } satisfies StyleCard;
  });
}

export function getStats(): LandingStats {
  return {
    models: listModels().length,
    cameraMoves: CAMERA_MOTIONS.length,
    effects: EFFECTS.length,
    templates: APPS.length,
    styles: STYLES.length,
  };
}
