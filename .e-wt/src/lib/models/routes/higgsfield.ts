/**
 * Provider catalog — owner: WP2 (Higgsfield REST api.higgsfield.ai, research 04 §2.12).
 * Adds Higgsfield routes to shared model ids and defines Higgsfield-only models
 * (Cinema Studio 4.0, Soul, Genjutsu). Endpoints are REST model paths; mappers live in
 * src/server/providers/higgsfield/mappers.ts.
 */
import type { TaskKind } from "@/lib/types/generation";
import type { ModelDef, ModelRoute } from "../types";
import type { ProviderCatalog } from "./index";

const hf = (endpoint: string, kinds: TaskKind[], mapper: string, params?: Record<string, unknown>): ModelRoute => ({
  provider: "higgsfield",
  endpoint,
  kinds,
  mapper,
  ...(params ? { params } : {}),
});

/** Provider USD → credits (×100 × 1.3), one decimal (same rule as catalog.ts). */
const usd = (dollars: number): number => Math.round(dollars * 130 * 10) / 10;

const MODELS: ModelDef[] = [
  {
    id: "higgsfield-cinema-studio-4",
    name: "Cinema Studio 4.0",
    vendor: "Higgsfield",
    family: "higgsfield-cinema",
    modality: "video",
    kinds: ["text-to-video", "image-to-video", "reference-to-video"],
    description:
      "Film-rig controls in one model: 33 native camera movements, genre, era, lens and lighting, with up to 30 reference images, 10 videos and 10 audio clips (4-30 s).",
    tags: ["new", "pro", "cinematic", "audio"],
    capabilities: {
      aspectRatios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
      durations: [4, 5, 6, 8, 10, 12, 15, 20, 25, 30],
      maxDurationSec: 30,
      resolutions: ["480p", "720p"],
      nativeAudio: true,
      nativeDialogue: true,
      cameraControl: "native",
      multiShot: true,
      maxReferenceImages: 30,
    },
    pricing: { unit: "second", credits: usd(0.4623), byResolution: { "480p": usd(0.2057) } },
    routes: [hf("higgsfield/cinema-studio/4.0", ["text-to-video", "image-to-video", "reference-to-video"], "hf-cinema-studio")],
    quality: 5,
    speed: 2,
    strengths: ["establishing", "character", "motion-control", "long-take", "consistency", "dialogue"],
    defaults: { aspectRatio: "16:9", resolution: "720p", durationSec: 8 },
  },
  {
    id: "higgsfield-soul",
    name: "Soul 2.0",
    vendor: "Higgsfield",
    family: "higgsfield-soul",
    modality: "image",
    kinds: ["text-to-image", "image-to-image"],
    description: "Fashion-grade photoreal portraits with built-in looks; pairs with trained character references.",
    tags: ["new", "fast"],
    capabilities: {
      aspectRatios: ["16:9", "3:2", "4:3", "1:1", "3:4", "2:3", "9:16"],
      resolutions: ["720p", "1080p"],
      maxOutputs: 4,
      maxReferenceImages: 1,
      supportsSeed: true,
    },
    pricing: { unit: "image", credits: usd(0.0057), byResolution: { "720p": usd(0.0032) }, minimum: 1 },
    routes: [
      hf("higgsfield-ai/soul/v2/standard", ["text-to-image"], "hf-soul"),
      hf("higgsfield-ai/soul/v2/image-to-image", ["image-to-image"], "hf-soul"),
    ],
    quality: 4,
    speed: 5,
    strengths: ["photoreal", "character"],
    defaults: { aspectRatio: "3:4", resolution: "1080p", numOutputs: 1 },
  },
  {
    id: "higgsfield-soul-cinema",
    name: "Soul Cinema",
    vendor: "Higgsfield",
    family: "higgsfield-soul",
    modality: "image",
    kinds: ["text-to-image"],
    description: "Cinematic film stills with anamorphic framing; ideal keyframes for video.",
    tags: ["cinematic"],
    capabilities: {
      aspectRatios: ["21:9", "16:9", "3:2", "4:3", "1:1", "3:4", "2:3", "9:16"],
      resolutions: ["720p", "1080p"],
      maxOutputs: 4,
      supportsSeed: true,
    },
    pricing: { unit: "image", credits: usd(0.0057), minimum: 1 },
    routes: [hf("higgsfield-ai/soul/cinema", ["text-to-image"], "hf-soul")],
    quality: 4,
    speed: 5,
    strengths: ["establishing", "photoreal"],
    defaults: { aspectRatio: "21:9", resolution: "1080p", numOutputs: 1 },
  },
  {
    id: "higgsfield-genjutsu-motion",
    name: "Genjutsu Motion Transfer",
    vendor: "Higgsfield",
    family: "higgsfield-genjutsu",
    modality: "video",
    kinds: ["motion-transfer"],
    description: "Puts your characters into the exact motion of a source video (4-30 s).",
    tags: ["pro"],
    capabilities: { resolutions: ["480p", "720p", "1080p"], maxDurationSec: 30, maxReferenceImages: 8 },
    pricing: { unit: "second", credits: usd(0.681), byResolution: { "480p": usd(0.318), "1080p": usd(1.632) } },
    routes: [hf("higgsfield/genjutsu/motion-transfer/v1.0", ["motion-transfer"], "hf-genjutsu")],
    quality: 5,
    speed: 2,
    strengths: ["motion-control", "character"],
    defaults: { resolution: "720p" },
  },
  {
    id: "higgsfield-genjutsu-light",
    name: "Genjutsu Light Motion Transfer",
    vendor: "Higgsfield",
    family: "higgsfield-genjutsu",
    modality: "video",
    kinds: ["motion-transfer"],
    description: "Budget motion transfer using the first 15 s of the source video.",
    tags: ["fast"],
    capabilities: { resolutions: ["480p", "720p", "1080p"], maxDurationSec: 15, maxReferenceImages: 8 },
    pricing: { unit: "second", credits: usd(0.1), byResolution: { "480p": usd(0.05), "1080p": usd(0.2) } },
    routes: [hf("higgsfield/genjutsu-light/motion-transfer/v1.0", ["motion-transfer"], "hf-genjutsu")],
    quality: 3,
    speed: 4,
    strengths: ["motion-control"],
    defaults: { resolution: "720p" },
  },
  {
    id: "higgsfield-genjutsu-swap",
    name: "Genjutsu Object Swap",
    vendor: "Higgsfield",
    family: "higgsfield-genjutsu",
    modality: "video",
    kinds: ["video-to-video", "face-swap-video"],
    description: "Replaces a person or object throughout a video with your reference, keeping motion and camera.",
    tags: ["pro"],
    capabilities: { resolutions: ["480p", "720p", "1080p"], maxDurationSec: 30, maxReferenceImages: 8 },
    pricing: { unit: "second", credits: usd(0.681), byResolution: { "480p": usd(0.318), "1080p": usd(1.632) } },
    routes: [hf("higgsfield/genjutsu/object-swap/v1.0", ["video-to-video", "face-swap-video"], "hf-genjutsu")],
    quality: 5,
    speed: 2,
    strengths: ["vfx", "character"],
    defaults: { resolution: "720p" },
  },
  {
    id: "higgsfield-genjutsu-restyle",
    name: "Genjutsu Restyle",
    vendor: "Higgsfield",
    family: "higgsfield-genjutsu",
    modality: "video",
    kinds: ["video-to-video"],
    description: "Restyles a whole video into a new look from a prompt or up to 5 style images.",
    tags: [],
    capabilities: { resolutions: ["480p", "720p", "1080p"], maxDurationSec: 30, maxReferenceImages: 5 },
    pricing: { unit: "second", credits: usd(0.681), byResolution: { "480p": usd(0.318), "1080p": usd(1.632) } },
    routes: [hf("higgsfield/genjutsu/restyle/v1.0", ["video-to-video"], "hf-genjutsu")],
    quality: 4,
    speed: 2,
    strengths: ["vfx", "anime"],
    defaults: { resolution: "720p" },
  },
];

/** Higgsfield REST routes for models defined in catalog.ts (appended after fal routes). */
const ROUTES: Record<string, ModelRoute[]> = {
  "seedance-2.5": [
    hf("bytedance/seedance-2.5/text-to-video", ["text-to-video"], "hf-seedance"),
    hf("bytedance/seedance-2.5/image-to-video", ["image-to-video", "frames-to-video"], "hf-seedance"),
    hf("bytedance/seedance-2.5/reference-to-video", ["reference-to-video"], "hf-seedance"),
    hf("bytedance/seedance-2.5/video-edit", ["video-to-video"], "hf-seedance"),
    hf("bytedance/seedance-2.5/video-extend", ["extend-video"], "hf-seedance"),
  ],
  "kling-4": [
    hf("kling-video/v4.0/text-to-video", ["text-to-video"], "hf-kling4"),
    hf("kling-video/v4.0/image-to-video", ["image-to-video", "frames-to-video"], "hf-kling4"),
    hf("kling-video/v4.0/reference-to-video", ["reference-to-video"], "hf-kling4"),
    hf("kling-video/v4.0/video-edit", ["video-to-video"], "hf-kling4"),
  ],
  "kling-4-flash": [
    hf("kling-video/v4.0-flash/text-to-video", ["text-to-video"], "hf-kling4"),
    hf("kling-video/v4.0-flash/image-to-video", ["image-to-video"], "hf-kling4"),
    hf("kling-video/v4.0-flash/reference-to-video", ["reference-to-video"], "hf-kling4"),
    hf("kling-video/v4.0-flash/video-edit", ["video-to-video"], "hf-kling4"),
  ],
  "kling-motion-control": [hf("kling-video/v3/motion-control/pro", ["motion-transfer"], "hf-kling-motion")],
  "wan-3.0": [
    hf("alibaba/wan-3.0/text-to-video", ["text-to-video"], "hf-wan"),
    hf("alibaba/wan-3.0/image-to-video", ["image-to-video", "frames-to-video"], "hf-wan"),
    hf("alibaba/wan-3.0/reference-to-video", ["reference-to-video"], "hf-wan"),
  ],
  "wan-3.0-prime": [
    hf("alibaba/wan-3.0-prime/text-to-video", ["text-to-video"], "hf-wan"),
    hf("alibaba/wan-3.0-prime/image-to-video", ["image-to-video", "frames-to-video"], "hf-wan"),
    hf("alibaba/wan-3.0-prime/reference-to-video", ["reference-to-video"], "hf-wan"),
  ],
  "wan-2.7": [
    hf("wan/v2.7/text-to-video", ["text-to-video"], "hf-wan"),
    hf("wan/v2.7/image-to-video", ["image-to-video", "frames-to-video"], "hf-wan"),
    hf("wan/v2.7/reference-to-video", ["reference-to-video"], "hf-wan"),
  ],
  "ltx-2.5": [
    hf("lightricks/ltx-2.5/text-to-video/pro", ["text-to-video"], "hf-ltx"),
    hf("lightricks/ltx-2.5/image-to-video/pro", ["image-to-video", "frames-to-video"], "hf-ltx"),
  ],
  "pixverse-v6": [
    hf("pixverse/v6/text-to-video", ["text-to-video"], "hf-pixverse"),
    hf("pixverse/v6/image-to-video", ["image-to-video", "frames-to-video"], "hf-pixverse"),
  ],
  "grok-imagine-video": [hf("xai/grok-imagine-video/v1.5/reference-to-video", ["reference-to-video", "image-to-video"], "hf-grok-video")],
  "qwen-image-3": [
    hf("alibaba/qwen-image-3/text-to-image", ["text-to-image"], "hf-qwen-image"),
    hf("alibaba/qwen-image-3/edit", ["image-edit"], "hf-qwen-image"),
  ],
  "recraft-4.1": [hf("recraft/v4.1/text-to-image", ["text-to-image"], "hf-recraft")],
};

export const HIGGSFIELD_CATALOG: ProviderCatalog = { models: MODELS, routes: ROUTES };
