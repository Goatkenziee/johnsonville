import "server-only";
/**
 * Replicate prediction input mappers, keyed by route.mapper (routes with provider
 * "replicate" in src/lib/models/catalog.ts). Input names follow each model's published
 * schema on replicate.com; unknown keys are ignored by Cog, but wrong types are rejected.
 */
import { aspect, clampInt, first, need, refImages, res, seconds, snap, type MapCtx, type Mapper, type MapResult } from "../fal/request";

const ok = (body: Record<string, unknown>): MapResult => ({ body });
const startImage = (c: MapCtx) => first(c.media.startFrame, c.media.sourceImage, c.media.references[0]);

/** google/veo-3.1(-fast): `image` start frame, `last_frame`, `reference_images`. */
const veo: Mapper = (c) =>
  ok({
    prompt: c.prompt,
    aspect_ratio: aspect(c, ["16:9", "9:16"] as const, "16:9"),
    duration: snap(seconds(c, 8), [4, 6, 8]),
    resolution: res(c, { "720p": "720p", "1080p": "1080p" }, "1080p"),
    generate_audio: c.params.audio ?? true,
    negative_prompt: c.negativePrompt,
    seed: c.params.seed,
    image: c.kind === "image-to-video" || c.kind === "frames-to-video" ? need(startImage(c), "start frame") : undefined,
    last_frame: c.kind === "frames-to-video" ? need(c.media.endFrame, "end frame") : undefined,
    reference_images: c.kind === "reference-to-video" ? refImages(c, 3, { includeSource: true }) : undefined,
  });

/** google/nano-banana-pro: `image_input` list, "1K" | "2K" | "4K". */
const nanoBanana: Mapper = (c) => {
  const images = refImages(c, 14, { includeSource: true, includeFrames: true });
  if (c.kind !== "text-to-image" && !images.length) need(undefined, "source image");
  return ok({
    prompt: c.prompt,
    image_input: images,
    aspect_ratio: aspect(c, ["21:9", "16:9", "3:2", "4:3", "5:4", "1:1", "4:5", "3:4", "2:3", "9:16"] as const, images.length ? "match_input_image" : "1:1"),
    resolution: res(c, { "1k": "1K", "2k": "2K", "4k": "4K" }, "1K"),
    output_format: "png",
  });
};

/** 851-labs/background-remover */
const rmbg: Mapper = (c) => ok({ image: need(first(c.media.sourceImage, c.media.startFrame, c.media.references[0]), "source image"), format: "png", background_type: "rgba" });

/** topazlabs/image-upscale: upscale_factor as "2x" | "4x" | "6x". */
const topazImage: Mapper = (c) => {
  const factor = snap(c.params.scale ?? 2, [2, 4, 6]);
  return ok({ image: need(first(c.media.sourceImage, c.media.startFrame), "source image"), upscale_factor: `${factor}x`, enhance_model: "Standard V2", output_format: "png" });
};

/** zsxkib/mmaudio: video → synced audio, or text → audio when no video is given. */
const mmaudio: Mapper = (c) =>
  ok({
    video: c.kind === "video-to-audio" ? need(first(c.media.sourceVideo, c.media.referenceVideos[0]), "source video") : undefined,
    prompt: c.prompt || "",
    negative_prompt: c.negativePrompt,
    duration: clampInt(c.durationSec ?? c.media.sourceDurationSec ?? 8, 1, 30),
    seed: c.params.seed,
  });

export const REPLICATE_MAPPERS: Record<string, Mapper> = {
  "replicate-veo": veo,
  "replicate-nano-banana": nanoBanana,
  "replicate-rmbg": rmbg,
  "replicate-topaz-image": topazImage,
  "replicate-mmaudio": mmaudio,
};
