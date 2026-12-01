/**
 * Provider catalog — owner: WP3. Self-hosted ComfyUI (COMFYUI_URL). Each model is one
 * bundled API-format workflow (route endpoint = workflow id in
 * src/server/providers/comfyui/workflow.ts). Running on your own GPU costs no provider
 * fees, so these are priced at a token 1 credit per second for platform-hosted servers
 * (BYOK servers are free, as for every BYOK route).
 */
import type { ModelDef } from "../types";
import type { ProviderCatalog } from "./index";

const MODELS: ModelDef[] = [
  {
    id: "wan-2.2-local",
    name: "Wan 2.2 14B (self-hosted)",
    vendor: "Alibaba (open weights)",
    family: "wan-2.2",
    modality: "video",
    kinds: ["text-to-video", "image-to-video", "frames-to-video"],
    description:
      "Open-weights Wan 2.2 14B on your own ComfyUI server: text, first-frame or first+last-frame to video at 16 fps (up to ~7.5 s). Ideal for frame-chained continuous shots.",
    tags: ["open-source", "unlimited"],
    capabilities: {
      aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
      maxDurationSec: 7,
      durations: [3, 4, 5, 6, 7],
      resolutions: ["480p", "720p"],
      supportsEndFrame: true,
      supportsNegativePrompt: true,
      supportsSeed: true,
      cameraControl: "prompt",
    },
    pricing: { unit: "second", credits: 1 },
    routes: [{ provider: "comfyui", endpoint: "wan22-flf2v", kinds: ["text-to-video", "image-to-video", "frames-to-video"] }],
    quality: 3,
    speed: 2,
    strengths: ["consistency", "long-take"],
    defaults: { aspectRatio: "16:9", resolution: "720p", durationSec: 5 },
  },
  {
    id: "ltx-video-local",
    name: "LTX-Video (self-hosted)",
    vendor: "Lightricks (open weights)",
    family: "ltx-video",
    modality: "video",
    kinds: ["image-to-video"],
    description:
      "Fast open-weights LTX-Video image-to-video on your own ComfyUI server at 24 fps (up to ~10 s). Great for quick previews and animatics.",
    tags: ["open-source", "fast", "unlimited"],
    capabilities: {
      aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
      maxDurationSec: 10,
      resolutions: ["480p", "720p"],
      supportsNegativePrompt: true,
      supportsSeed: true,
      cameraControl: "prompt",
    },
    pricing: { unit: "second", credits: 1 },
    routes: [{ provider: "comfyui", endpoint: "ltxv-i2v", kinds: ["image-to-video"] }],
    quality: 2,
    speed: 4,
    strengths: ["establishing"],
    defaults: { aspectRatio: "16:9", resolution: "720p", durationSec: 5 },
  },
];

export const SELF_HOSTED_CATALOG: ProviderCatalog = { models: MODELS, routes: {} };
