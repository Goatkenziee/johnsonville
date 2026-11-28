/**
 * Model catalog contract. The catalog itself lives in ./catalog.ts (isomorphic data,
 * shown in pickers) and every entry lists ordered provider routes. The worker picks the
 * first route whose provider is configured for the requesting user (BYOK key > platform
 * key), falling back to the offline mock provider when MOCK_MODE allows it.
 */
import type {
  AspectRatio,
  Modality,
  ProviderId,
  Resolution,
  TaskKind,
} from "@/lib/types/generation";

export interface ModelRoute {
  provider: ProviderId;
  /** Provider-specific endpoint / model id, e.g. "fal-ai/kling-video/v2.6/pro/image-to-video". */
  endpoint: string;
  /** Restrict this route to some task kinds (defaults to all kinds of the model). */
  kinds?: TaskKind[];
  /**
   * Name of the request mapper inside the provider module that converts our generic
   * request into this endpoint's parameters (e.g. "kling", "veo", "seedance").
   */
  mapper?: string;
  /** Static params always sent to this endpoint. */
  params?: Record<string, unknown>;
}

export interface ModelCapabilities {
  aspectRatios?: AspectRatio[];
  /** Allowed durations in seconds (discrete); omit for free-form. */
  durations?: number[];
  maxDurationSec?: number;
  resolutions?: Resolution[];
  maxOutputs?: number;
  maxReferenceImages?: number;
  supportsEndFrame?: boolean;
  supportsNegativePrompt?: boolean;
  supportsSeed?: boolean;
  /** Generates synchronized audio (dialogue / SFX) natively. */
  nativeAudio?: boolean;
  /** Can speak dialogue lines with lip-sync natively (Veo 3.x, Sora 2 ...). */
  nativeDialogue?: boolean;
  /** How camera motion is controlled: via prompt language, native parameters, or not at all. */
  cameraControl?: "prompt" | "native" | "none";
  /** Supports multi-shot sequences inside one generation. */
  multiShot?: boolean;
  /** Max upscale factor for upscalers. */
  maxScale?: number;
}

export type PricingUnit = "image" | "second" | "request" | "1k_chars" | "minute";

export interface ModelPricing {
  unit: PricingUnit;
  /** Credits per unit at the default resolution. 1 credit ~= $0.01 of provider cost x margin. */
  credits: number;
  /** Optional per-resolution overrides (credits per unit). */
  byResolution?: Partial<Record<Resolution, number>>;
  /** Multiplier applied when params.audio is true. */
  audioMultiplier?: number;
  /** Minimum charge per request. */
  minimum?: number;
}

export interface ModelDef {
  id: string;
  name: string;
  vendor: string;
  family: string;
  modality: Modality;
  kinds: TaskKind[];
  description: string;
  /** Badges: "new", "pro", "fast", "audio", "4k", "unlimited", "open-source", "cinematic" ... */
  tags: string[];
  capabilities: ModelCapabilities;
  pricing: ModelPricing;
  routes: ModelRoute[];
  /** 1-5 subjective scores used by the Director's model router and the picker sort. */
  quality: number;
  speed: number;
  /** Strengths the Director router matches against shot needs. */
  strengths?: Array<
    | "dialogue"
    | "action"
    | "establishing"
    | "vfx"
    | "product"
    | "character"
    | "anime"
    | "photoreal"
    | "text-rendering"
    | "consistency"
    | "motion-control"
    | "long-take"
  >;
  defaults?: {
    aspectRatio?: AspectRatio;
    resolution?: Resolution;
    durationSec?: number;
    numOutputs?: number;
  };
  /** Hidden from pickers (internal utility models, e.g. frame interpolation). */
  hidden?: boolean;
}
