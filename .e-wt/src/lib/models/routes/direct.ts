/**
 * Provider catalog — owner: WP3. Direct vendor APIs (Google Gemini API, OpenAI, Runway,
 * Luma, Kling, MiniMax): extra routes for shared model ids plus models only these APIs
 * serve. Endpoints are the vendor's model ids; the adapters in src/server/providers/<id>
 * read `route.endpoint` as the model name and spread `route.params` into the request, so a
 * renamed vendor model can be fixed here without touching adapter code.
 */
import type { TaskKind } from "@/lib/types/generation";
import type { ModelDef, ModelRoute } from "../types";
import type { ProviderCatalog } from "./index";

type DirectProvider = "google" | "openai" | "runway" | "luma" | "kling" | "minimax" | "mcp";

const r = (provider: DirectProvider, endpoint: string, kinds: TaskKind[], params?: Record<string, unknown>): ModelRoute => ({
  provider,
  endpoint,
  kinds,
  ...(params ? { params } : {}),
});

/** Provider USD → credits (×100 × 1.3), one decimal (same rule as catalog.ts). */
const usd = (dollars: number): number => Math.round(dollars * 130 * 10) / 10;

const VIDEO_GEN: TaskKind[] = ["text-to-video", "image-to-video", "frames-to-video"];

const MODELS: ModelDef[] = [
  {
    id: "runway-gen-4.5",
    name: "Runway Gen-4.5",
    vendor: "Runway",
    family: "runway-gen4",
    modality: "video",
    kinds: ["text-to-video", "image-to-video"],
    description:
      "Runway's flagship text and image-to-video model: strong physical motion, prompt adherence and cinematic camera work, 2-10 s clips.",
    tags: ["pro", "cinematic"],
    capabilities: {
      aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
      durations: [2, 3, 4, 5, 6, 7, 8, 9, 10],
      maxDurationSec: 10,
      resolutions: ["720p"],
      supportsSeed: true,
      cameraControl: "prompt",
    },
    pricing: { unit: "second", credits: usd(0.12) },
    routes: [r("runway", "gen4.5", ["text-to-video", "image-to-video"])],
    quality: 5,
    speed: 3,
    strengths: ["action", "establishing", "photoreal", "vfx"],
    defaults: { aspectRatio: "16:9", resolution: "720p", durationSec: 5 },
  },
  {
    id: "runway-aleph",
    name: "Runway Aleph",
    vendor: "Runway",
    family: "runway-aleph",
    modality: "video",
    kinds: ["video-to-video"],
    description:
      "In-context video editing: restyle, relight, change weather or props, add or remove objects and re-angle an existing clip from a text instruction (optional reference keyframe).",
    tags: ["pro", "vfx"],
    capabilities: {
      aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
      maxDurationSec: 10,
      resolutions: ["720p"],
      supportsSeed: true,
      maxReferenceImages: 1,
    },
    pricing: { unit: "second", credits: usd(0.15) },
    routes: [r("runway", "aleph2", ["video-to-video"])],
    quality: 5,
    speed: 2,
    strengths: ["vfx", "consistency"],
    defaults: { aspectRatio: "16:9", resolution: "720p" },
  },
  {
    id: "runway-video-upscale",
    name: "Creative Video Upscale (Runway)",
    vendor: "Runway",
    family: "runway-upscale",
    modality: "video",
    kinds: ["upscale-video"],
    description: "Detail-adding video upscaler served through the Runway API: 1K, 2K or 4K output from a source clip.",
    tags: ["4k"],
    capabilities: { resolutions: ["1080p", "2k", "4k"], maxScale: 4 },
    pricing: { unit: "second", credits: usd(0.1) },
    routes: [r("runway", "magnific_video_upscaler_creative", ["upscale-video"])],
    quality: 4,
    speed: 2,
    defaults: { resolution: "4k" },
  },
  {
    id: "luma-photon",
    name: "Luma Photon",
    vendor: "Luma",
    family: "luma-photon",
    modality: "image",
    kinds: ["text-to-image", "image-to-image", "image-edit"],
    description: "Luma's image model: natural lighting, accurate composition, image / style / character references and modify-image edits.",
    tags: ["fast"],
    capabilities: {
      aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
      resolutions: ["1080p"],
      maxReferenceImages: 4,
      maxOutputs: 1,
    },
    pricing: { unit: "image", credits: usd(0.02) },
    routes: [r("luma", "photon-1", ["text-to-image", "image-to-image", "image-edit"])],
    quality: 4,
    speed: 4,
    strengths: ["photoreal", "character"],
    defaults: { aspectRatio: "16:9", resolution: "1080p", numOutputs: 1 },
  },
  {
    id: "kling-lipsync",
    name: "Kling Lip Sync",
    vendor: "Kling",
    family: "kling-lipsync",
    modality: "video",
    kinds: ["lipsync"],
    description: "Re-times a speaker's mouth to new dialogue: driving audio file or text with a Kling voice (official Kling API).",
    tags: ["audio"],
    capabilities: { maxDurationSec: 60 },
    pricing: { unit: "second", credits: usd(0.07), minimum: usd(0.35) },
    routes: [r("kling", "kling-lipsync", ["lipsync"])],
    quality: 4,
    speed: 3,
    strengths: ["dialogue"],
  },
  {
    id: "minimax-speech-2.8",
    name: "MiniMax Speech 2.8 HD",
    vendor: "MiniMax",
    family: "minimax-speech",
    modality: "audio",
    kinds: ["text-to-speech"],
    description: "Expressive multilingual text-to-speech with emotion control and a large preset voice library (MiniMax API).",
    tags: ["audio"],
    capabilities: {},
    pricing: { unit: "1k_chars", credits: usd(0.1), minimum: 1 },
    routes: [r("minimax", "speech-2.8-hd", ["text-to-speech"])],
    quality: 4,
    speed: 4,
    strengths: ["dialogue"],
  },
];

/**
 * Routes through the user's own Higgsfield account over MCP (Settings → Connections →
 * Higgsfield account). Endpoint "higgsfield:<MCP model id>" (research 04 §6.5); the mcp
 * adapter only picks these when that connection is live. Params go flat into the tool's
 * `params` (e.g. Seedance `mode`).
 */
const HF_VIDEO: TaskKind[] = ["text-to-video", "image-to-video", "frames-to-video", "reference-to-video"];
const HF_IMAGE: TaskKind[] = ["text-to-image", "image-to-image", "image-edit"];
const hfm = (model: string, kinds: TaskKind[], params?: Record<string, unknown>) => r("mcp", `higgsfield:${model}`, kinds, params);
const HIGGSFIELD_MCP_ROUTES: Record<string, ModelRoute[]> = {
  "seedance-2.5": [
    hfm("seedance_2_5", ["text-to-video"], { mode: "t2v" }),
    hfm("seedance_2_5", ["image-to-video", "frames-to-video", "reference-to-video"], { mode: "omni_reference" }),
    hfm("seedance_2_5", ["video-to-video"], { mode: "video_edit" }),
    hfm("seedance_2_5", ["extend-video"], { mode: "video_extension", extension_mode: "forward" }),
  ],
  "seedance-2.5-flash": [hfm("seedance_2_5_flash", HF_VIDEO)],
  "kling-4": [hfm("kling4_0", HF_VIDEO)],
  "kling-4-flash": [hfm("kling_4_0_flash", ["text-to-video", "image-to-video", "reference-to-video"])],
  "kling-3": [hfm("kling3_0", ["text-to-video", "image-to-video", "frames-to-video"], { mode: "pro" })],
  "veo-3.1": [hfm("veo3_1", ["text-to-video", "image-to-video"])],
  "veo-3.1-fast": [hfm("veo3_1", ["text-to-video", "image-to-video"], { variant: "veo-3-1-fast" })],
  "veo-3.1-lite": [hfm("veo3_1_lite", ["text-to-video", "image-to-video", "frames-to-video"])],
  "gemini-omni-flash": [hfm("gemini_omni_flash_1_2", HF_VIDEO)],
  "wan-3.0": [hfm("wan3_0", HF_VIDEO)],
  "wan-3.0-prime": [hfm("wan3_0_prime", HF_VIDEO)],
  "wan-2.7": [hfm("wan2_7", HF_VIDEO)],
  "minimax-h3-max": [hfm("minimax_h3_max", HF_VIDEO)],
  "flux-3-video": [hfm("flux_3_video", ["text-to-video", "image-to-video"])],
  "higgsfield-cinema-studio-4": [hfm("cinematic_studio_video_4_0", ["text-to-video", "image-to-video", "reference-to-video"])],
  "nano-banana-pro": [hfm("nano_banana_pro", HF_IMAGE)],
  "nano-banana-2": [hfm("nano_banana_2", HF_IMAGE)],
  "gpt-image-2": [hfm("gpt_image_2", ["text-to-image", "image-edit"])],
  "seedream-5.5": [hfm("seedream_5_5", HF_IMAGE)],
  "flux-3": [hfm("flux_3_image", HF_IMAGE)],
  "ideogram-4.6": [hfm("ideogram_4_6", ["text-to-image"])],
  "recraft-4.1": [hfm("recraft_v4_1", ["text-to-image"])],
  "kling-image-4": [hfm("kling_image_4_0", ["text-to-image", "image-to-image"])],
  "higgsfield-soul": [hfm("soul_2", ["text-to-image", "image-to-image"])],
  "topaz-video-upscale": [r("mcp", "higgsfield:topaz_video", ["upscale-video"])],
};

/** Direct routes appended to models defined in catalog.ts (after the aggregator routes). */
const ROUTES: Record<string, ModelRoute[]> = {
  // Google Gemini API (Veo via generateVideos; Nano Banana via generateContent).
  "veo-3.1": [r("google", "veo-3.1-generate-preview", ["text-to-video", "image-to-video", "frames-to-video", "reference-to-video", "extend-video"])],
  "veo-3.1-fast": [r("google", "veo-3.1-fast-generate-preview", ["text-to-video", "image-to-video", "frames-to-video", "extend-video"])],
  "veo-3.1-lite": [r("google", "veo-3.1-lite-generate-preview", VIDEO_GEN)],
  "nano-banana-pro": [r("google", "gemini-3-pro-image", ["text-to-image", "image-edit", "image-to-image"])],
  "nano-banana-2": [r("google", "gemini-3.1-flash-image", ["text-to-image", "image-edit", "image-to-image"])],
  // OpenAI Images API.
  "gpt-image-2": [r("openai", "gpt-image-2", ["text-to-image", "image-edit", "inpaint"])],
  // Luma Dream Machine API (keyframes + modify-video).
  "luma-ray-3.2": [r("luma", "ray-3.2", ["text-to-video", "image-to-video", "frames-to-video", "video-to-video"])],
  // Kling official API (start + end frame via image_tail, multi-image references).
  "kling-4": [r("kling", "kling-v4", ["text-to-video", "image-to-video", "frames-to-video", "reference-to-video"])],
  "kling-4-flash": [r("kling", "kling-v4-flash", ["text-to-video", "image-to-video", "reference-to-video"])],
  "kling-3": [r("kling", "kling-v3", VIDEO_GEN)],
  // MiniMax official API.
  "minimax-h3-max": [r("minimax", "MiniMax-H3-Max", ["text-to-video", "image-to-video", "frames-to-video", "reference-to-video"])],
  "minimax-h3-turbo": [r("minimax", "MiniMax-H3-Turbo", ["text-to-video", "image-to-video", "frames-to-video", "reference-to-video"])],
  "minimax-music-2.6": [r("minimax", "music-2.6", ["music"])],
};

function mergeRoutes(...maps: Array<Record<string, ModelRoute[]>>): Record<string, ModelRoute[]> {
  const out: Record<string, ModelRoute[]> = {};
  for (const m of maps) for (const [id, routes] of Object.entries(m)) (out[id] ??= []).push(...routes);
  return out;
}

export const DIRECT_CATALOG: ProviderCatalog = { models: MODELS, routes: mergeRoutes(ROUTES, HIGGSFIELD_MCP_ROUTES) };
