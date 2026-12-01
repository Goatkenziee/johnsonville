import "server-only";
/**
 * Higgsfield REST request mappers (research 04 §2.12 / §7.2 table), keyed by route.mapper.
 * Rules: flat bodies, no nulls, no empty strings / arrays (Seedance schemas reject them and
 * unknown keys), integer durations, negative prompts appended as "Avoid: …" where the model
 * has no field, native camera movement for Cinema Studio 4.0 and LTX 2.5.
 */
import { aspect, clampInt, first, need, nativeCamera, numOutputs, refImages, res, seconds, snap, type MapCtx, type Mapper, type MapResult } from "../fal/request";

const ok = (body: Record<string, unknown>, keep?: string[]): MapResult => (keep ? { body, keep } : { body });
const startImage = (c: MapCtx) => first(c.media.startFrame, c.media.sourceImage, c.media.references[0]);
const audioOn = (c: MapCtx) => c.params.audio ?? true;
const withAvoid = (c: MapCtx) => (c.negativePrompt ? `${c.prompt} Avoid: ${c.negativePrompt}.` : c.prompt);
const endsWith = (c: MapCtx, s: string) => c.endpoint.endsWith(s);
const SIX = ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] as const;

const hfSeedance: Mapper = (c) => {
  const base: Record<string, unknown> = {
    prompt: need(withAvoid(c) || undefined, "prompt"),
    duration: clampInt(seconds(c), 4, 30),
    resolution: res(c, { "480p": "480p", "720p": "720p", "1080p": "1080p" }, "720p"),
    generate_audio: audioOn(c),
    bitrate_mode: "high",
  };
  if (endsWith(c, "/video-extend")) return ok({ prompt: base.prompt, video_url: need(c.media.sourceVideo, "source video"), duration: base.duration, generate_audio: audioOn(c) });
  if (endsWith(c, "/video-edit")) return ok({ prompt: base.prompt, video_url: need(c.media.sourceVideo, "source video"), image_urls: refImages(c, 30), generate_audio: audioOn(c) });
  if (endsWith(c, "/image-to-video")) return ok({ ...base, image_url: need(startImage(c), "start frame"), end_image_url: c.media.endFrame });
  if (endsWith(c, "/reference-to-video")) {
    const images = refImages(c, 30, { includeSource: true, includeFrames: true });
    if (!images.length && !c.media.referenceVideos.length && !c.media.referenceAudios.length) need(undefined, "at least one reference");
    return ok({ ...base, aspect_ratio: aspect(c, SIX, "16:9"), image_urls: images, video_urls: c.media.referenceVideos.slice(0, 10), audio_urls: c.media.referenceAudios.slice(0, 10) });
  }
  return ok({ ...base, aspect_ratio: aspect(c, SIX, "16:9") });
};

const hfKling4: Mapper = (c) => {
  const flash = c.endpoint.includes("v4.0-flash");
  const base: Record<string, unknown> = {
    prompt: c.prompt,
    duration: clampInt(seconds(c, 10), 3, flash ? 20 : 30),
    resolution: flash ? "720p" : res(c, { "720p": "720p", "1080p": "1080p" }, "1080p"),
  };
  const ar = ["21:9", "16:9", "9:16", "1:1"] as const;
  if (endsWith(c, "/video-edit")) return ok({ prompt: c.prompt, video_url: need(c.media.sourceVideo, "source video"), image_urls: refImages(c, 10), aspect_ratio: aspect(c, ar, "adaptive") });
  if (endsWith(c, "/image-to-video")) return ok({ ...base, image_url: need(startImage(c), "start frame"), end_image_url: flash ? undefined : c.media.endFrame });
  if (endsWith(c, "/reference-to-video")) {
    const images = refImages(c, 10, { includeSource: true });
    const prompt = images.length && !/@image_\d/i.test(c.prompt) ? `${c.prompt} Featuring ${images.map((_, i) => `@image_${i + 1}`).join(", ")}.` : c.prompt;
    return ok({ ...base, prompt, aspect_ratio: aspect(c, ar, "adaptive"), image_urls: images, video_urls: c.media.referenceVideos.slice(0, 5) });
  }
  return ok({ ...base, aspect_ratio: aspect(c, ar, "16:9") });
};

const hfKlingMotion: Mapper = (c) =>
  ok({
    prompt: c.prompt || undefined,
    image_url: need(first(c.media.references[0], c.media.sourceImage, c.media.startFrame), "character image"),
    video_url: need(first(c.media.drivingVideo, c.media.sourceVideo), "driving video"),
    keep_original_sound: "yes",
    character_orientation: "video",
  });

/** Wan 3.0 (alibaba/wan-3.0*) and Wan 2.7 (wan/v2.7). */
const hfWan: Mapper = (c) => {
  const v27 = c.endpoint.startsWith("wan/v2.7");
  const ar = aspect(c, ["16:9", "4:3", "1:1", "3:4", "9:16"] as const);
  const base: Record<string, unknown> = {
    prompt: c.prompt,
    seed: c.params.seed,
    duration: clampInt(seconds(c), 2, v27 ? (endsWith(c, "/reference-to-video") ? 10 : 15) : 30),
    resolution: v27 ? res(c, { "720p": "720p", "1080p": "1080p" }, "1080p") : res(c, { "480p": "480p", "720p": "720p", "1080p": "1080p" }, "1080p"),
    ...(v27 ? { negative_prompt: c.negativePrompt, audio_url: c.media.sourceAudio } : { generate_audio: audioOn(c) }),
  };
  if (endsWith(c, "/image-to-video")) return ok({ ...base, image_url: need(startImage(c), "start frame"), end_image_url: c.media.endFrame });
  if (endsWith(c, "/reference-to-video")) {
    return ok({
      ...base,
      aspect_ratio: ar ?? (v27 ? "16:9" : "adaptive"),
      image_urls: refImages(c, 10, { includeSource: true, includeFrames: true }),
      video_urls: c.media.referenceVideos.slice(0, 5),
      audio_urls: v27 ? undefined : c.media.referenceAudios.slice(0, 5),
    });
  }
  return ok({ ...base, aspect_ratio: ar ?? "16:9" });
};

const hfLtx: Mapper = (c) => {
  const camera = nativeCamera(c, "ltx")?.camera_motion;
  const body: Record<string, unknown> = {
    prompt: c.prompt,
    duration: snap(seconds(c, 6), [6, 8, 10]),
    resolution: res(c, { "720p": "720p", "1080p": "1080p" }, "1080p"),
    aspect_ratio: aspect(c, ["16:9", "9:16"] as const, "16:9"),
    generate_audio: audioOn(c),
    camera_movement: typeof camera === "string" ? camera : undefined,
  };
  if (c.endpoint.includes("/image-to-video")) return ok({ ...body, image_url: need(startImage(c), "start frame"), end_image_url: c.media.endFrame });
  return ok(body);
};

const hfPixverse: Mapper = (c) => {
  const body: Record<string, unknown> = {
    prompt: c.prompt,
    negative_prompt: c.negativePrompt,
    seed: c.params.seed,
    duration: clampInt(seconds(c), 1, 15),
    resolution: res(c, { "540p": "540p", "720p": "720p", "1080p": "1080p" }, "720p"),
    generate_audio: c.params.audio ?? false,
  };
  if (endsWith(c, "/image-to-video")) return ok({ ...body, image_url: need(startImage(c), "start frame"), end_image_url: c.media.endFrame });
  return ok({ ...body, aspect_ratio: aspect(c, ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"] as const, "16:9") });
};

const hfGrokVideo: Mapper = (c) =>
  ok({
    prompt: c.prompt,
    image_url: c.kind === "image-to-video" ? need(startImage(c), "start frame") : c.media.startFrame,
    image_urls: refImages(c, 7, { includeSource: c.kind !== "image-to-video" }),
    audio_url: c.media.sourceAudio,
    duration: clampInt(seconds(c, 6), 1, 15),
    resolution: res(c, { "480p": "480p", "720p": "720p", "1080p": "1080p" }, "720p"),
  });

/** Cinema Studio 4.0: references (start frame first), native `camera_movement` (33 values). */
const hfCinemaStudio: Mapper = (c) => {
  const camera = nativeCamera(c, "higgsfield")?.camera_movement;
  const images = refImages(c, 30, { includeFrames: true, includeSource: true });
  if (c.kind === "image-to-video" && !images.length) need(undefined, "start frame");
  return ok({
    prompt: need(withAvoid(c) || undefined, "prompt"),
    image_urls: images,
    video_urls: c.media.referenceVideos.slice(0, 10),
    audio_urls: c.media.referenceAudios.slice(0, 10),
    duration: clampInt(seconds(c, 8), 4, 30),
    resolution: res(c, { "480p": "480p", "720p": "720p" }, "720p"),
    aspect_ratio: aspect(c, SIX, "16:9"),
    generate_audio: audioOn(c),
    camera_movement: typeof camera === "string" ? camera : undefined,
  });
};

/** Soul v2 / Soul Cinema: batch 1|4, 720p|1080p, seed 1–1,000,000. */
const hfSoul: Mapper = (c) => {
  const wanted = numOutputs(c, 4);
  const body: Record<string, unknown> = {
    prompt: c.prompt,
    aspect_ratio: aspect(c, ["21:9", "16:9", "3:2", "4:3", "1:1", "3:4", "2:3", "9:16"] as const, "3:4"),
    resolution: res(c, { "720p": "720p", "1080p": "1080p", "1k": "720p", "2k": "1080p" }, "1080p"),
    batch_size: wanted > 1 ? 4 : 1,
    enhance_prompt: false,
    seed: c.params.seed !== undefined ? clampInt(c.params.seed, 1, 1_000_000) : undefined,
  };
  if (endsWith(c, "/image-to-image")) return ok({ ...body, image_url: need(first(c.media.sourceImage, c.media.references[0]), "source image") });
  return ok(body);
};

/** Genjutsu (motion transfer, object swap, restyle): `prompt: ""` is valid and kept. */
const hfGenjutsu: Mapper = (c) => {
  const restyle = c.endpoint.includes("/restyle/");
  const images = refImages(c, restyle ? 5 : 8, { includeSource: true });
  if (!restyle && !images.length) need(undefined, "reference image");
  return ok({
    video_url: need(first(c.media.drivingVideo, c.media.sourceVideo), "source video"),
    image_urls: images,
    prompt: c.prompt ?? "",
    resolution: res(c, { "480p": "480p", "720p": "720p", "1080p": "1080p" }, "720p"),
  }, ["prompt"]);
};

const hfQwenImage: Mapper = (c) => {
  const edit = endsWith(c, "/edit");
  const images = refImages(c, 3, { includeSource: true });
  return ok({
    prompt: c.prompt,
    negative_prompt: c.negativePrompt,
    seed: c.params.seed,
    aspect_ratio: aspect(c, ["21:9", "16:9", "3:2", "4:3", "1:1", "3:4", "2:3", "9:16"] as const, "1:1"),
    resolution: res(c, { "1k": "1k", "2k": "2k" }, "1k"),
    image_urls: edit ? need(images.length ? images : undefined, "source image") : undefined,
  });
};

const hfRecraft: Mapper = (c) => ok({ prompt: c.prompt, aspect_ratio: aspect(c, ["16:9", "4:3", "1:1", "3:4", "9:16"] as const, "1:1"), resolution: res(c, { "1k": "1k", "2k": "2k" }, "1k") });

export const HIGGSFIELD_MAPPERS: Record<string, Mapper> = {
  "hf-seedance": hfSeedance,
  "hf-kling4": hfKling4,
  "hf-kling-motion": hfKlingMotion,
  "hf-wan": hfWan,
  "hf-ltx": hfLtx,
  "hf-pixverse": hfPixverse,
  "hf-grok-video": hfGrokVideo,
  "hf-cinema-studio": hfCinemaStudio,
  "hf-soul": hfSoul,
  "hf-genjutsu": hfGenjutsu,
  "hf-qwen-image": hfQwenImage,
  "hf-recraft": hfRecraft,
};
