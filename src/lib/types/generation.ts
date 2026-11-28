/**
 * Isomorphic generation types shared by the UI, the public API, the MCP server,
 * the job worker and every provider adapter. Keep this file dependency-free
 * (zod only) so it can be imported from client components.
 */
import { z } from "zod";

/** Every unit of generative work the platform can perform. */
export const TASK_KINDS = [
  // image
  "text-to-image",
  "image-to-image",
  "image-edit",
  "inpaint",
  "outpaint",
  "upscale-image",
  "remove-background",
  "relight",
  "face-swap-image",
  "virtual-try-on",
  // video
  "text-to-video",
  "image-to-video",
  "frames-to-video",
  "reference-to-video",
  "video-to-video",
  "extend-video",
  "upscale-video",
  "lipsync",
  "talking-avatar",
  "motion-transfer",
  "face-swap-video",
  // audio
  "text-to-speech",
  "sound-effect",
  "music",
  "video-to-audio",
  "speech-to-text",
] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export type Modality = "image" | "video" | "audio" | "text";

export const TASK_MODALITY: Record<TaskKind, Modality> = {
  "text-to-image": "image",
  "image-to-image": "image",
  "image-edit": "image",
  inpaint: "image",
  outpaint: "image",
  "upscale-image": "image",
  "remove-background": "image",
  relight: "image",
  "face-swap-image": "image",
  "virtual-try-on": "image",
  "text-to-video": "video",
  "image-to-video": "video",
  "frames-to-video": "video",
  "reference-to-video": "video",
  "video-to-video": "video",
  "extend-video": "video",
  "upscale-video": "video",
  lipsync: "video",
  "talking-avatar": "video",
  "motion-transfer": "video",
  "face-swap-video": "video",
  "text-to-speech": "audio",
  "sound-effect": "audio",
  music: "audio",
  "video-to-audio": "audio",
  "speech-to-text": "text",
};

export const ASPECT_RATIOS = [
  "21:9",
  "16:9",
  "3:2",
  "4:3",
  "5:4",
  "1:1",
  "4:5",
  "3:4",
  "2:3",
  "9:16",
] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

export const RESOLUTIONS = [
  "480p",
  "540p",
  "720p",
  "1080p",
  "1440p",
  "2160p",
  "1k",
  "2k",
  "4k",
] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

/** Role an input asset plays in a generation. */
export const INPUT_ROLES = [
  "reference", // identity / subject / style reference image(s)
  "start_frame",
  "end_frame",
  "source_image", // image being edited / upscaled / relit
  "source_video", // video being edited / extended / upscaled / lip-synced
  "source_audio", // driving audio (lipsync, avatar)
  "mask",
  "face", // face to swap in
  "style",
  "garment",
  "driving_video", // motion transfer source
] as const;
export type InputRole = (typeof INPUT_ROLES)[number];

export const inputRefSchema = z.object({
  role: z.enum(INPUT_ROLES),
  assetId: z.string().min(1),
});
export type InputRef = z.infer<typeof inputRefSchema>;

export const generationParamsSchema = z.object({
  prompt: z.string().max(8000).optional(),
  negativePrompt: z.string().max(4000).optional(),
  aspectRatio: z.enum(ASPECT_RATIOS).optional(),
  resolution: z.enum(RESOLUTIONS).optional(),
  durationSec: z.number().positive().max(600).optional(),
  numOutputs: z.number().int().min(1).max(8).optional(),
  seed: z.number().int().min(0).optional(),
  audio: z.boolean().optional(),
  enhancePrompt: z.boolean().optional(),
  /** Preset ids from src/lib/presets */
  cameraMotionId: z.string().optional(),
  effectId: z.string().optional(),
  styleId: z.string().optional(),
  motionStrength: z.number().min(0).max(1).optional(),
  /** Audio / speech */
  text: z.string().max(20000).optional(),
  voiceId: z.string().optional(),
  language: z.string().optional(),
  /** Cast members (characters table ids) whose references should be injected */
  characterIds: z.array(z.string()).max(8).optional(),
  quality: z.enum(["draft", "standard", "high"]).optional(),
  guidance: z.number().optional(),
  steps: z.number().int().optional(),
  /** Upscale factor for upscale tasks */
  scale: z.number().min(1).max(8).optional(),
  /** Model-specific passthrough parameters (validated by the provider mapper) */
  extra: z.record(z.string(), z.unknown()).optional(),
});
export type GenerationParams = z.infer<typeof generationParamsSchema>;

export const GENERATION_STATUSES = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "canceled",
] as const;
export type GenerationStatus = (typeof GENERATION_STATUSES)[number];

/** Body accepted by POST /api/v1/generations (and the MCP generate tools). */
export const createGenerationSchema = z.object({
  kind: z.enum(TASK_KINDS),
  modelId: z.string().min(1),
  params: generationParamsSchema.default({}),
  inputs: z.array(inputRefSchema).max(16).default([]),
  projectId: z.string().optional(),
  parentId: z.string().optional(),
  appSlug: z.string().optional(),
  isPublic: z.boolean().optional(),
  /** Optional idempotency key so retries from clients don't double-charge. */
  idempotencyKey: z.string().max(200).optional(),
});
export type CreateGenerationInput = z.infer<typeof createGenerationSchema>;

export type BillingMode = "platform" | "byok" | "mock" | "free";

export const PROVIDER_IDS = [
  "fal",
  "replicate",
  "higgsfield",
  "mcp",
  "google",
  "openai",
  "runway",
  "luma",
  "kling",
  "minimax",
  "elevenlabs",
  "comfyui",
  "mock",
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** Shape the UI receives for a generation (GET /api/v1/generations/:id). */
export interface GenerationDTO {
  id: string;
  kind: TaskKind;
  modelId: string;
  modelName: string;
  provider: ProviderId | null;
  status: GenerationStatus;
  progress: number;
  prompt: string | null;
  params: GenerationParams;
  inputs: InputRef[];
  outputs: AssetDTO[];
  error: string | null;
  costCredits: number;
  billing: BillingMode;
  isPublic: boolean;
  likesCount: number;
  parentId: string | null;
  appSlug: string | null;
  createdAt: string;
  completedAt: string | null;
}

export type AssetKind = "image" | "video" | "audio" | "subtitle" | "document";

export interface AssetDTO {
  id: string;
  kind: AssetKind;
  mime: string;
  url: string; // signed or public URL usable directly in <img>/<video>/<audio>
  thumbnailUrl: string | null;
  posterUrl: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  sizeBytes: number | null;
  title: string | null;
  source: string;
  createdAt: string;
}
