/**
 * Canonical model catalog (owner: WP2 catalog-providers). Base definitions with fal.ai
 * routes; other providers add routes/models in ./routes/<provider>.ts which index.ts
 * merges. Keep ids stable: they are stored in generations.model_id.
 */
import type { ModelDef } from "./types";

export const BASE_MODELS: ModelDef[] = [
  {
    id: "nano-banana-pro",
    name: "Nano Banana Pro",
    vendor: "Google",
    family: "nano-banana",
    modality: "image",
    kinds: ["text-to-image", "image-edit"],
    description: "Google's most capable image model: precise edits, multi-reference composition, legible text.",
    tags: ["pro", "consistency"],
    capabilities: {
      aspectRatios: ["21:9", "16:9", "3:2", "4:3", "5:4", "1:1", "4:5", "3:4", "2:3", "9:16"],
      resolutions: ["1k", "2k", "4k"],
      maxOutputs: 4,
      maxReferenceImages: 14,
    },
    pricing: { unit: "image", credits: 15, byResolution: { "4k": 30 } },
    routes: [
      { provider: "fal", endpoint: "fal-ai/nano-banana-pro", kinds: ["text-to-image"], mapper: "nano-banana" },
      { provider: "fal", endpoint: "fal-ai/nano-banana-pro/edit", kinds: ["image-edit"], mapper: "nano-banana" },
    ],
    quality: 5,
    speed: 3,
    strengths: ["consistency", "photoreal", "text-rendering", "character"],
    defaults: { aspectRatio: "16:9", resolution: "1k", numOutputs: 1 },
  },
  {
    id: "kling-4",
    name: "Kling 4.0",
    vendor: "Kuaishou",
    family: "kling",
    modality: "video",
    kinds: ["text-to-video", "image-to-video", "frames-to-video", "reference-to-video"],
    description: "Cinematic motion, multi-shot sequences up to 30 s, start / middle / end keyframes.",
    tags: ["new", "pro", "cinematic", "audio"],
    capabilities: {
      aspectRatios: ["16:9", "9:16", "1:1"],
      durations: [5, 10, 15, 20, 30],
      maxDurationSec: 30,
      resolutions: ["720p", "1080p"],
      supportsEndFrame: true,
      supportsNegativePrompt: true,
      nativeAudio: true,
      cameraControl: "prompt",
      multiShot: true,
      maxReferenceImages: 10,
    },
    pricing: { unit: "second", credits: 14, byResolution: { "1080p": 20 } },
    routes: [
      { provider: "fal", endpoint: "kling/v4/text-to-video", kinds: ["text-to-video"], mapper: "kling-v4" },
      { provider: "fal", endpoint: "kling/v4/image-to-video", kinds: ["image-to-video", "frames-to-video"], mapper: "kling-v4" },
      { provider: "fal", endpoint: "kling/v4/reference-to-video", kinds: ["reference-to-video"], mapper: "kling-v4" },
    ],
    quality: 5,
    speed: 3,
    strengths: ["action", "character", "establishing", "long-take", "motion-control"],
    defaults: { aspectRatio: "16:9", resolution: "1080p", durationSec: 5 },
  },
];
