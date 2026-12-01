import "server-only";
/**
 * fal request mappers, keyed by `ModelRoute.mapper` (src/lib/models/catalog.ts). Each one
 * converts our generic request into one endpoint family's input schema with the exact JSON
 * types the endpoint expects (research 05 §8 + Appendix A / @fal-ai/client endpoint types):
 * e.g. Kling 3 and Seedance take string durations ("5"), Veo "8s", Kling 4 / Wan / Omni
 * integers, MiniMax uppercase resolutions ("768P").
 */
import {
  aspect,
  clamp,
  clampInt,
  first,
  imageSize,
  need,
  nativeCamera,
  numOutputs,
  qualityLevel,
  refImages,
  res,
  seconds,
  snap,
  speechText,
  type MapCtx,
  type Mapper,
  type MapResult,
} from "./request";

const VIDEO_6 = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"] as const;
const SEEDANCE_AR = ["auto", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] as const;
const IMAGE_AR = ["21:9", "16:9", "3:2", "4:3", "5:4", "1:1", "4:5", "3:4", "2:3", "9:16"] as const;

const isEndpoint = (c: MapCtx, suffix: string) => c.endpoint.endsWith(suffix);
const startImage = (c: MapCtx) => first(c.media.startFrame, c.media.sourceImage, c.media.references[0]);
const seed = (c: MapCtx) => c.params.seed;
const audioOn = (c: MapCtx, fallback = true) => c.params.audio ?? fallback;
const ok = (body: Record<string, unknown>, endpoint?: string): MapResult => (endpoint ? { body, endpoint } : { body });

/** Kling 4.0 / 4.0 Flash: integer duration 3–30 (flash 3–20), elements via `@ImageN`. */
const klingV4: Mapper = (c) => {
  const flash = c.endpoint.includes("/flash/");
  const base: Record<string, unknown> = {
    prompt: c.prompt,
    duration: clampInt(seconds(c), 3, flash ? 20 : 30),
    resolution: flash ? "720p" : res(c, { "720p": "720p", "1080p": "1080p", "2160p": "4k" }, "1080p"),
  };
  if (isEndpoint(c, "/text-to-video")) return ok({ ...base, aspect_ratio: aspect(c, VIDEO_6, "16:9") });
  if (isEndpoint(c, "/image-to-video")) {
    return ok({
      ...base,
      start_image_url: need(startImage(c), "start frame"),
      end_image_url: flash ? undefined : c.media.endFrame,
      middle_image_urls: flash ? undefined : c.media.middleFrames.slice(0, 8),
    });
  }
  // reference-to-video
  const images = refImages(c, 10);
  const mentionsRefs = /@image\d/i.test(c.prompt);
  return ok({
    ...base,
    prompt: images.length && !mentionsRefs ? `${c.prompt} Featuring ${images.map((_, i) => `@Image${i + 1}`).join(", ")}.` : c.prompt,
    aspect_ratio: aspect(c, ["auto", ...VIDEO_6] as const, "auto"),
    image_urls: images,
    video_urls: c.media.referenceVideos.slice(0, 5),
    start_image_url: c.media.startFrame,
    end_image_url: c.media.endFrame,
  });
};

const klingV4Edit: Mapper = (c) =>
  ok({
    prompt: c.prompt,
    video_url: need(c.media.sourceVideo, "source video"),
    image_urls: refImages(c, 10),
    resolution: c.endpoint.includes("/flash/") ? undefined : res(c, { "720p": "720p", "1080p": "1080p" }, "1080p"),
    duration: c.durationSec ? clampInt(c.durationSec, 3, 30) : undefined,
  });

/** Kling 3.0: string durations "3"–"15", native audio flag, negative prompt. */
const klingV3: Mapper = (c) => {
  const body: Record<string, unknown> = {
    prompt: c.prompt,
    duration: String(clampInt(seconds(c), 3, 15)),
    generate_audio: audioOn(c),
    negative_prompt: c.negativePrompt,
  };
  if (isEndpoint(c, "/image-to-video")) return ok({ ...body, start_image_url: need(startImage(c), "start frame"), end_image_url: c.media.endFrame });
  return ok({ ...body, aspect_ratio: aspect(c, ["16:9", "9:16", "1:1"] as const, "16:9") });
};

const klingMotion: Mapper = (c) =>
  ok({
    prompt: c.prompt || undefined,
    image_url: need(first(c.media.references[0], c.media.sourceImage, c.media.startFrame), "character image"),
    video_url: need(first(c.media.drivingVideo, c.media.sourceVideo, c.media.referenceVideos[0]), "driving video"),
    character_orientation: "video",
    keep_original_sound: true,
  });

/** Seedance 2.5 (US / flash): string durations "4"–"30", R2V task switch for edit / extend. */
const seedance: Mapper = (c) => {
  const flash = c.endpoint.includes("/flash/");
  const base: Record<string, unknown> = {
    prompt: c.prompt,
    duration: String(clampInt(seconds(c), 4, 30)),
    resolution: flash ? res(c, { "480p": "480p", "720p": "720p" }, "720p") : res(c, { "480p": "480p", "720p": "720p", "1080p": "1080p", "2160p": "4k" }, "720p"),
    generate_audio: audioOn(c),
  };
  if (isEndpoint(c, "/text-to-video")) return ok({ ...base, aspect_ratio: aspect(c, SEEDANCE_AR, "16:9") });
  if (isEndpoint(c, "/image-to-video")) return ok({ ...base, image_url: need(startImage(c), "start frame"), end_image_url: c.media.endFrame });
  // reference-to-video, also used for edit / extension of a source clip
  const task = c.kind === "extend-video" ? "extension" : c.kind === "video-to-video" ? "editing" : "reference";
  const videos = [...(task !== "reference" ? [need(c.media.sourceVideo, "source video")] : []), ...c.media.referenceVideos].slice(0, 10);
  const images = refImages(c, 30, { includeFrames: true, includeSource: true });
  if (task === "reference" && !images.length && !videos.length && !c.media.referenceAudios.length) need(undefined, "at least one reference image, video or audio");
  return ok({
    ...base,
    task,
    aspect_ratio: aspect(c, SEEDANCE_AR, "auto"),
    image_urls: images,
    video_urls: videos,
    audio_urls: [...c.media.referenceAudios, ...(c.media.sourceAudio ? [c.media.sourceAudio] : [])].slice(0, 10),
    seed: seed(c),
    // Editing keeps the source length; generation honours the requested duration.
    duration: task === "editing" ? "auto" : base.duration,
  });
};

/** Veo 3.1 (std / fast / lite): "4s" | "6s" | "8s" (R2V 8s, extend 7s). */
const veo: Mapper = (c) => {
  const lite = c.endpoint.includes("/lite");
  const common: Record<string, unknown> = {
    prompt: c.prompt,
    duration: `${snap(seconds(c, 8), [4, 6, 8])}s`,
    generate_audio: audioOn(c),
    resolution: lite ? res(c, { "720p": "720p", "1080p": "1080p" }, "720p") : res(c, { "720p": "720p", "1080p": "1080p", "2160p": "4k" }, "1080p"),
    negative_prompt: c.negativePrompt,
    seed: seed(c),
  };
  const ar = aspect(c, ["16:9", "9:16"] as const);
  if (isEndpoint(c, "/extend-video")) {
    return ok({ prompt: c.prompt, video_url: need(c.media.sourceVideo, "source video"), duration: "7s", generate_audio: audioOn(c), resolution: "720p", negative_prompt: c.negativePrompt, seed: seed(c) });
  }
  if (isEndpoint(c, "/reference-to-video")) {
    const refs = refImages(c, 3, { includeSource: true });
    return ok({ ...common, duration: "8s", image_urls: need(refs.length ? refs : undefined, "reference images"), aspect_ratio: ar ?? "16:9" });
  }
  const flfEndpoint = c.endpoint.replace(/\/image-to-video$/, "/first-last-frame-to-video");
  if (isEndpoint(c, "/first-last-frame-to-video") || (isEndpoint(c, "/image-to-video") && c.media.endFrame)) {
    return ok(
      { ...common, first_frame_url: need(startImage(c), "first frame"), last_frame_url: need(c.media.endFrame, "last frame"), aspect_ratio: ar ?? "auto" },
      isEndpoint(c, "/image-to-video") ? flfEndpoint : undefined,
    );
  }
  if (isEndpoint(c, "/image-to-video")) return ok({ ...common, image_url: need(startImage(c), "start frame"), aspect_ratio: ar ?? "auto" });
  return ok({ ...common, aspect_ratio: ar ?? "16:9" });
};

/** Gemini Omni Flash 1.2: integer 3–15 s, always-on audio; edit / extend / upscale. */
const geminiOmni: Mapper = (c) => {
  const resolution = res(c, { "720p": "720p", "1080p": "1080p", "2160p": "4k" }, "720p");
  if (isEndpoint(c, "/upscale")) {
    return ok({ video_url: need(c.media.sourceVideo, "source video"), resolution: res(c, { "720p": "720p", "1080p": "1080p", "2160p": "4k" }, "1080p") });
  }
  if (isEndpoint(c, "/edit")) return ok({ prompt: c.prompt, video_url: need(c.media.sourceVideo, "source video"), resolution });
  if (isEndpoint(c, "/extend")) return ok({ prompt: c.prompt, video_url: need(c.media.sourceVideo, "source video"), duration: clampInt(seconds(c, 5), 3, 10) });
  const base: Record<string, unknown> = { prompt: c.prompt, duration: clampInt(seconds(c, 8), 3, 15), resolution, aspect_ratio: aspect(c, ["16:9", "9:16"] as const, "16:9") };
  if (isEndpoint(c, "/image-to-video")) return ok({ ...base, image_url: need(startImage(c), "start frame"), end_image_url: c.media.endFrame });
  if (isEndpoint(c, "/reference-to-video")) {
    return ok({ ...base, image_urls: refImages(c, 7, { includeSource: true, includeFrames: true }), reference_video_urls: c.media.referenceVideos.slice(0, 3) });
  }
  return ok(base);
};

/** Wan 3.0 / 3.0 Prime: integer 2–30, `audio` bool, `start_image_url`. */
const wan3: Mapper = (c) => {
  const base: Record<string, unknown> = {
    prompt: c.prompt,
    duration: clampInt(seconds(c), 2, 30),
    resolution: res(c, { "480p": "480p", "720p": "720p", "1080p": "1080p" }, "720p"),
    audio: audioOn(c),
    seed: seed(c),
  };
  const ar = aspect(c, ["16:9", "4:3", "1:1", "3:4", "9:16"] as const);
  if (isEndpoint(c, "/image-to-video")) return ok({ ...base, start_image_url: need(startImage(c), "start frame"), end_image_url: c.media.endFrame, aspect_ratio: ar ?? "adaptive" });
  if (isEndpoint(c, "/reference-to-video")) {
    return ok({
      ...base,
      aspect_ratio: ar ?? "adaptive",
      reference_image_urls: refImages(c, 10, { includeSource: true, includeFrames: true }),
      reference_video_urls: c.media.referenceVideos.slice(0, 5),
      reference_audio_urls: c.media.referenceAudios.slice(0, 5),
    });
  }
  return ok({ ...base, aspect_ratio: ar ?? "16:9" });
};

/** Wan 2.7: integer 2–15, negative prompt, audio-driven, continue a clip via `video_url`. */
const wan27: Mapper = (c) => {
  const base: Record<string, unknown> = {
    prompt: c.prompt,
    resolution: res(c, { "720p": "720p", "1080p": "1080p" }, "720p"),
    negative_prompt: c.negativePrompt,
    seed: seed(c),
  };
  const ar = aspect(c, ["16:9", "9:16", "1:1", "4:3", "3:4"] as const, "16:9");
  if (isEndpoint(c, "/edit-video")) {
    return ok({ prompt: c.prompt, video_url: need(c.media.sourceVideo, "source video"), reference_image_url: c.media.references[0], resolution: base.resolution, seed: seed(c), audio_setting: "auto" });
  }
  if (isEndpoint(c, "/reference-to-video")) {
    return ok({ ...base, duration: clampInt(seconds(c), 2, 10), aspect_ratio: ar, reference_image_urls: refImages(c, 5, { includeSource: true }), reference_video_urls: c.media.referenceVideos.slice(0, 3) });
  }
  const duration = clampInt(seconds(c), 2, 15);
  if (isEndpoint(c, "/image-to-video")) {
    if (c.kind === "extend-video") return ok({ ...base, duration, video_url: need(c.media.sourceVideo, "source video"), audio_url: c.media.sourceAudio });
    return ok({ ...base, duration, image_url: need(startImage(c), "start frame"), end_image_url: c.media.endFrame, audio_url: c.media.sourceAudio });
  }
  return ok({ ...base, duration, aspect_ratio: ar, audio_url: c.media.sourceAudio });
};

/** MiniMax H3 Max / Turbo: number duration, uppercase resolutions, required prompt_expansion_mode. */
const minimaxH3: Mapper = (c) => {
  const resolution = res(c, { "480p": "480P", "720p": "768P", "1080p": "1080P" }, "768P");
  const expansion = typeof c.params.extra?.prompt_expansion_mode === "string" ? (c.params.extra.prompt_expansion_mode as string) : c.params.enhancePrompt ? "disabled" : "fast";
  const duration = Math.round(clamp(seconds(c, 6), 0.92, 15) * 100) / 100;
  if (isEndpoint(c, "/extend-video")) {
    return ok({
      prompt: c.prompt,
      video_url: need(c.media.sourceVideo, "source video"),
      duration: Math.round(clamp(seconds(c, 6), 1, 15) * 100) / 100,
      output: "extended",
      resolution,
      aspect_ratio: "auto",
      reference_audio_urls: c.media.referenceAudios.slice(0, 3),
      seed: seed(c),
    });
  }
  const base: Record<string, unknown> = { prompt: c.prompt, prompt_expansion_mode: expansion, duration, resolution, seed: seed(c) };
  if (isEndpoint(c, "/image-to-video")) {
    const start = startImage(c);
    const camera = nativeCamera(c, "minimax");
    // Native camera presets live on the H3 Max camera-controls endpoint (start frame only).
    if (camera && start && !c.media.endFrame && c.endpoint.startsWith("minimax/h3-max/")) {
      return ok({ ...base, image_url: start, ...camera }, "minimax/h3-max/camera-controls");
    }
    if (!start && !c.media.endFrame) need(undefined, "start or end frame");
    return ok({ ...base, image_url: start, end_image_url: c.media.endFrame, target_audio_url: c.media.sourceAudio });
  }
  if (isEndpoint(c, "/reference-to-video")) {
    return ok({
      ...base,
      aspect_ratio: aspect(c, ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] as const, "adaptive"),
      reference_image_urls: refImages(c, 12, { includeSource: true }),
      reference_video_urls: c.media.referenceVideos.slice(0, 3),
      reference_audio_urls: c.media.referenceAudios.slice(0, 3),
      image_url: c.media.startFrame,
      end_image_url: c.media.endFrame,
    });
  }
  return ok({ ...base, aspect_ratio: aspect(c, ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] as const, "16:9"), target_audio_url: c.media.sourceAudio });
};

/** LTX 2.3 (+fast): integer 6/8/10 (fast to 20 s; > 10 s only at 25 fps / 1080p). */
const ltx23: Mapper = (c) => {
  const fast = c.endpoint.endsWith("/fast");
  if (isEndpoint(c, "/extend-video")) {
    return ok({ prompt: c.prompt || undefined, video_url: need(c.media.sourceVideo, "source video"), duration: clampInt(seconds(c), 2, 20), mode: "end" });
  }
  const duration = fast ? snap(seconds(c, 8), [6, 8, 10, 12, 14, 16, 18, 20]) : snap(seconds(c, 6), [6, 8, 10]);
  const long = duration > 10;
  const body: Record<string, unknown> = {
    prompt: c.prompt,
    duration,
    resolution: long ? "1080p" : res(c, { "1080p": "1080p", "1440p": "1440p", "2160p": "2160p" }, "1080p"),
    fps: long ? 25 : undefined,
    generate_audio: audioOn(c),
  };
  if (c.endpoint.includes("/image-to-video")) {
    return ok({ ...body, image_url: need(startImage(c), "start frame"), end_image_url: c.media.endFrame, aspect_ratio: aspect(c, ["16:9", "9:16"] as const, "auto") });
  }
  return ok({ ...body, aspect_ratio: aspect(c, ["16:9", "9:16"] as const, "16:9") });
};

/** LTX 2.5 Pro: native `camera_motion` from the camera preset. */
const ltx25: Mapper = (c) => {
  const body: Record<string, unknown> = {
    prompt: c.prompt,
    duration: snap(seconds(c, 6), [6, 8, 10]),
    resolution: res(c, { "720p": "720p", "1080p": "1080p" }, "1080p"),
    generate_audio: audioOn(c),
    ...(nativeCamera(c, "ltx") ?? {}),
  };
  if (c.endpoint.includes("/image-to-video")) {
    return ok({ ...body, image_url: need(startImage(c), "start frame"), end_image_url: c.media.endFrame, aspect_ratio: aspect(c, ["16:9", "9:16"] as const, "auto") });
  }
  return ok({ ...body, aspect_ratio: aspect(c, ["16:9", "9:16"] as const, "16:9") });
};

/** PixVerse V6: integer 1–15, `generate_audio_switch`, transition between two frames. */
const pixverseV6: Mapper = (c) => {
  const base: Record<string, unknown> = {
    prompt: c.prompt,
    duration: clampInt(seconds(c), 1, 15),
    resolution: res(c, { "540p": "540p", "720p": "720p", "1080p": "1080p" }, "720p"),
    negative_prompt: c.negativePrompt,
    seed: seed(c),
    generate_audio_switch: audioOn(c, false),
  };
  const ar = aspect(c, ["16:9", "4:3", "1:1", "3:4", "9:16", "2:3", "3:2", "21:9"] as const, "16:9");
  if (isEndpoint(c, "/extend")) return ok({ ...base, video_url: need(c.media.sourceVideo, "source video") });
  if (isEndpoint(c, "/transition")) {
    return ok({ ...base, aspect_ratio: ar, first_image_url: need(startImage(c), "first frame"), end_image_url: need(c.media.endFrame, "end frame") });
  }
  if (isEndpoint(c, "/image-to-video")) return ok({ ...base, image_url: need(startImage(c), "start frame") });
  return ok({ ...base, aspect_ratio: ar });
};

/** Luma Ray 3.2: "5s" | "10s", keyframes for frames-to-video, V2V edit strength. */
const lumaRay: Mapper = (c) => {
  const base: Record<string, unknown> = {
    prompt: c.prompt,
    duration: seconds(c) > 7.5 ? "10s" : "5s",
    resolution: res(c, { "540p": "540p", "720p": "720p", "1080p": "1080p" }, "720p"),
  };
  if (isEndpoint(c, "/video-to-video")) {
    return ok({ ...base, video_url: need(c.media.sourceVideo, "source video"), start_image_url: c.media.startFrame, edit_strength: "flex_1" });
  }
  const ar = aspect(c, ["3:4", "4:3", "1:1", "9:16", "16:9", "21:9"] as const, "16:9");
  if (isEndpoint(c, "/image-to-video")) {
    const middle = c.media.middleFrames.slice(0, 62);
    // Middle keyframes spread evenly between start (0) and end (last frame at 24 fps).
    const total = (base.duration === "10s" ? 10 : 5) * 24;
    return ok({
      ...base,
      aspect_ratio: ar,
      image_url: need(startImage(c), "start frame"),
      end_image_url: c.media.endFrame,
      keyframes: middle,
      keyframe_indexes: middle.length ? middle.map((_, i) => Math.round(((i + 1) * total) / (middle.length + 1))) : undefined,
    });
  }
  return ok({ ...base, aspect_ratio: ar });
};

/** Vidu Q4: integer 3–16, "2K"/"4K" uppercase above 1080p. */
const viduQ4: Mapper = (c) => {
  const base: Record<string, unknown> = {
    prompt: c.prompt,
    duration: clampInt(seconds(c), 3, 16),
    resolution: res(c, { "540p": "540p", "720p": "720p", "1080p": "1080p", "1440p": "2K", "2160p": "4K" }, "720p"),
    seed: seed(c),
  };
  if (isEndpoint(c, "/reference-to-video")) {
    const refs = refImages(c, 12, { includeSource: true, includeFrames: true });
    return ok({
      ...base,
      aspect_ratio: aspect(c, ["16:9", "9:16", "4:3", "3:4", "1:1"] as const, "16:9"),
      reference_image_urls: need(refs.length ? refs : undefined, "reference images"),
      reference_audio_urls: c.media.referenceAudios.slice(0, 3),
      audio: audioOn(c),
    });
  }
  return ok({ ...base, image_url: need(startImage(c), "start frame") });
};

/** FLUX 3 video: integer 5–20 or "auto"; keyframes (24 fps frame index) when middle frames given. */
const flux3Video: Mapper = (c) => {
  const resolution = res(c, { "720p": "720p", "1080p": "1080p", "1440p": "1440p", "2160p": "2160p" }, "720p");
  if (isEndpoint(c, "/edit-video")) return ok({ prompt: c.prompt, video_url: need(c.media.sourceVideo, "source video") });
  const duration = clampInt(seconds(c), 5, 20);
  const base: Record<string, unknown> = {
    prompt: c.prompt,
    duration,
    resolution,
    aspect_ratio: aspect(c, ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] as const, "auto"),
    generate_audio: audioOn(c),
  };
  if (isEndpoint(c, "/extend-video")) return ok({ ...base, video_url: need(c.media.sourceVideo, "source video") });
  if (isEndpoint(c, "/first-last-frame-to-video")) {
    const start = need(startImage(c), "start frame");
    const end = need(c.media.endFrame, "end frame");
    if (c.media.middleFrames.length) {
      const frames = [start, ...c.media.middleFrames.slice(0, 8), end];
      const last = duration * 24 - 1;
      const keyframes = frames.map((image_url, i) => ({ frame_index: Math.round((i * last) / (frames.length - 1)), image_url }));
      return ok({ ...base, keyframes }, "blackforestlabs/flux-3/keyframes-to-video");
    }
    return ok({ ...base, start_image_url: start, end_image_url: end });
  }
  if (isEndpoint(c, "/image-to-video")) return ok({ ...base, image_url: need(startImage(c), "start frame") });
  return ok(base);
};

/** Grok Imagine Video 1.5: integer 1–15; R2V ≤ 7 images at 480p / 720p. */
const grokVideo: Mapper = (c) => {
  const duration = clampInt(seconds(c, 6), 1, 15);
  if (isEndpoint(c, "/extend-video")) return ok({ prompt: c.prompt, video_url: need(c.media.sourceVideo, "source video"), duration });
  const ar = aspect(c, ["16:9", "4:3", "3:2", "1:1", "2:3", "3:4", "9:16"] as const, "16:9");
  if (isEndpoint(c, "/reference-to-video")) {
    const refs = refImages(c, 7, { includeSource: true, includeFrames: true });
    return ok({ prompt: c.prompt, duration, aspect_ratio: ar, resolution: res(c, { "480p": "480p", "720p": "720p" }, "720p"), reference_image_urls: need(refs.length ? refs : undefined, "reference images") });
  }
  const resolution = res(c, { "480p": "480p", "720p": "720p", "1080p": "1080p" }, "720p");
  if (isEndpoint(c, "/image-to-video")) return ok({ prompt: c.prompt, duration, resolution, image_url: need(startImage(c), "start frame") });
  return ok({ prompt: c.prompt, duration, resolution, aspect_ratio: ar });
};

/** FramePack: long open-weights I2V, `num_frames` at 30 fps (30–900). */
const framepack: Mapper = (c) =>
  ok({
    prompt: c.prompt,
    negative_prompt: c.negativePrompt,
    image_url: need(startImage(c), "start frame"),
    end_image_url: isEndpoint(c, "/flf2v") ? need(c.media.endFrame, "end frame") : undefined,
    num_frames: clampInt(seconds(c, 10) * 30, 30, 900),
    aspect_ratio: aspect(c, ["16:9", "9:16"] as const, "16:9"),
    resolution: res(c, { "480p": "480p", "720p": "720p" }, "480p"),
    seed: seed(c),
  });

// ---------------------------------------------------------------------------------------
// Image
// ---------------------------------------------------------------------------------------

/** Nano Banana Pro / 2 (+edit): "1K" | "2K" | "4K", up to 14 refs on edit. */
const nanoBanana: Mapper = (c) => {
  const edit = isEndpoint(c, "/edit");
  const images = refImages(c, 14, { includeSource: true, includeFrames: true });
  return ok({
    prompt: c.prompt,
    num_images: numOutputs(c, 4),
    aspect_ratio: aspect(c, IMAGE_AR, edit ? "auto" : "1:1"),
    resolution: res(c, { "1k": "1K", "2k": "2K", "4k": "4K" }, "1K"),
    image_urls: edit ? need(images.length ? images : undefined, "source image") : undefined,
    seed: seed(c),
    output_format: "png",
  });
};

/** Seedream 5.5: custom `image_size`, 1–6 images, ≤10 refs on edit. */
const seedream: Mapper = (c) => {
  const edit = isEndpoint(c, "/edit");
  const images = refImages(c, 10, { includeSource: true, includeFrames: true });
  return ok({
    prompt: c.prompt,
    num_images: numOutputs(c, 6),
    image_size: c.aspectRatio || c.media.sourceSize ? imageSize(c, { base: c.resolution === "1k" ? 1024 : 2048, maxEdge: 4096 }) : "auto_2K",
    image_urls: edit ? need(images.length ? images : undefined, "source image") : undefined,
  });
};

/** GPT Image 2 (+edit with mask): sizes are multiples of 16, max edge 3840, AR ≤ 3:1. */
const gptImage: Mapper = (c) => {
  const edit = isEndpoint(c, "/edit");
  const images = refImages(c, 16, { includeSource: true, includeFrames: true });
  return ok({
    prompt: c.prompt,
    num_images: numOutputs(c, 4),
    image_size: c.aspectRatio || c.media.sourceSize ? imageSize(c, { maxEdge: 3840, multiple: 16 }) : "auto",
    quality: qualityLevel(c, "high"),
    image_urls: edit ? need(images.length ? images : undefined, "source image") : undefined,
    mask_url: edit ? (c.kind === "inpaint" ? need(c.media.mask, "mask") : c.media.mask) : undefined,
    output_format: "png",
  });
};

/** FLUX 3 image: lowercase "1k" | "2k" | "4k". */
const flux3Image: Mapper = (c) => {
  const edit = isEndpoint(c, "/edit-image");
  const images = refImages(c, 10, { includeSource: true, includeFrames: true });
  return ok({
    prompt: c.prompt,
    aspect_ratio: aspect(c, IMAGE_AR, "auto"),
    resolution: res(c, { "1k": "1k", "2k": "2k", "4k": "4k" }, "1k"),
    image_urls: edit ? need(images.length ? images : undefined, "source image") : undefined,
    output_format: "png",
  });
};

/** Ideogram 4.6 (schema of v4.5): quality enum, masked edit with references. */
const ideogram: Mapper = (c) => {
  const quality = qualityLevel(c, "medium");
  if (isEndpoint(c, "/edit")) {
    return ok({
      prompt: c.prompt,
      image_url: need(first(c.media.sourceImage, c.media.startFrame), "source image"),
      mask_url: c.kind === "inpaint" ? need(c.media.mask, "mask") : c.media.mask,
      reference_image_urls: c.media.references.slice(0, 3),
      num_images: numOutputs(c, 8),
      quality,
      seed: seed(c),
    });
  }
  return ok({ prompt: c.prompt, image_size: imageSize(c, { maxEdge: 2048 }), num_images: numOutputs(c, 8), quality, seed: seed(c) });
};

const recraft: Mapper = (c) => ok({ prompt: c.prompt, image_size: imageSize(c, { maxEdge: 2048 }) });

/** Qwen Image 3 (+edit with 1–3 refs). */
const qwenImage: Mapper = (c) => {
  const edit = isEndpoint(c, "/edit");
  const images = refImages(c, 3, { includeSource: true });
  return ok({
    prompt: c.prompt,
    negative_prompt: c.negativePrompt,
    num_images: numOutputs(c, 4),
    image_size: imageSize(c, { base: c.resolution === "2k" ? 2048 : 1024, maxEdge: 2048, minEdge: 512 }),
    image_urls: edit ? need(images.length ? images : undefined, "source image") : undefined,
    seed: seed(c),
    output_format: "png",
  });
};

/** Kling Image 4: "2K" | "4K" | "8K". */
const klingImage: Mapper = (c) => {
  const i2i = isEndpoint(c, "/image-to-image");
  const images = refImages(c, 10, { includeSource: true, includeFrames: true });
  return ok({
    prompt: c.prompt,
    aspect_ratio: aspect(c, ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9"] as const, i2i ? "auto" : "16:9"),
    resolution: res(c, { "2k": "2K", "4k": "4K" }, "2K"),
    num_images: numOutputs(c, 4),
    image_urls: i2i ? need(images.length ? images : undefined, "source image") : undefined,
  });
};

// ---------------------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------------------
const sourceVideo = (c: MapCtx) => need(first(c.media.sourceVideo, c.media.referenceVideos[0]), "source video");
const sourceImage = (c: MapCtx) => need(first(c.media.sourceImage, c.media.startFrame, c.media.references[0]), "source image");
const scale = (c: MapCtx, max: number) => clamp(c.params.scale ?? 2, 1, max);

const topazVideo: Mapper = (c) => ok({ video_url: sourceVideo(c), upscale_factor: scale(c, 4), model: "Proteus", H264_output: true });

const seedvr: Mapper = (c) =>
  ok(
    c.params.scale
      ? { video_url: sourceVideo(c), upscale_mode: "factor", upscale_factor: scale(c, 4), output_format: "X264 (.mp4)" }
      : { video_url: sourceVideo(c), upscale_mode: "target", target_resolution: res(c, { "720p": "720p", "1080p": "1080p", "1440p": "1440p", "2160p": "2160p" }, "1080p"), output_format: "X264 (.mp4)" },
  );

const topazImage: Mapper = (c) => ok({ image_url: sourceImage(c), upscale_factor: scale(c, 6), model: "Standard V2", face_enhancement: true, output_format: "png" });

const briaRmbg: Mapper = (c) => ok({ image_url: sourceImage(c) });

/** IC-Light v2: light direction inferred from the prompt ("from the left" → Left). */
const iclight: Mapper = (c) => {
  const p = c.prompt.toLowerCase();
  const latent = /\bleft\b/.test(p) ? "Left" : /\bright\b/.test(p) ? "Right" : /\b(top|above|overhead)\b/.test(p) ? "Top" : /\b(bottom|below|under)\b/.test(p) ? "Bottom" : "None";
  return ok({
    image_url: sourceImage(c),
    prompt: need(c.prompt || undefined, "lighting description"),
    negative_prompt: c.negativePrompt,
    initial_latent: latent,
    num_images: numOutputs(c, 4),
    seed: seed(c),
    output_format: "png",
  });
};

const fluxFill: Mapper = (c) =>
  ok({ image_url: sourceImage(c), mask_url: need(c.media.mask, "mask"), prompt: need(c.prompt || undefined, "prompt"), num_images: numOutputs(c, 4), seed: seed(c), output_format: "png" });

/** FLUX.2 Pro outpaint: pixel padding computed from the source size and the target aspect. */
const fluxOutpaint: Mapper = (c) => {
  const size = c.media.sourceSize ?? { width: 1024, height: 1024 };
  const target = c.aspectRatio ? Number(c.aspectRatio.split(":")[0]) / Number(c.aspectRatio.split(":")[1]) : undefined;
  let left = 0;
  let right = 0;
  let top = 0;
  let bottom = 0;
  const current = size.width / size.height;
  if (!target || Math.abs(target - current) < 0.01) {
    // Same aspect: grow 25% on every side.
    left = right = Math.round(size.width * 0.25);
    top = bottom = Math.round(size.height * 0.25);
  } else if (target > current) {
    const extra = Math.round(size.height * target - size.width);
    left = Math.floor(extra / 2);
    right = extra - left;
  } else {
    const extra = Math.round(size.width / target - size.height);
    top = Math.floor(extra / 2);
    bottom = extra - top;
  }
  const cap = (v: number) => clampInt(v, 0, 2048);
  return ok({ image_url: sourceImage(c), expand_left: cap(left), expand_right: cap(right), expand_top: cap(top), expand_bottom: cap(bottom), output_format: "png" });
};

/** Identity-preserving face swap through an image edit model (target + face reference). */
const faceSwapEdit: Mapper = (c) => {
  const target = need(first(c.media.sourceImage, c.media.startFrame), "target image");
  const face = need(first(c.media.face, c.media.references[0]), "face image");
  const instruction =
    "Replace the face of the main person in the first image with the face from the second image. Keep the first image's pose, framing, hair, clothing, lighting and background; match skin tone and expression naturally.";
  return ok({ prompt: c.prompt ? `${instruction} ${c.prompt}` : instruction, image_urls: [target, face], num_images: 1, aspect_ratio: "auto", resolution: "2K", output_format: "png" });
};

const pixverseSwap: Mapper = (c) =>
  ok({
    video_url: sourceVideo(c),
    image_url: need(first(c.media.face, c.media.references[0], c.media.sourceImage), "face / character image"),
    mode: "person",
    resolution: res(c, { "540p": "540p", "720p": "720p" }, "720p"),
    original_sound_switch: true,
    seed: seed(c),
  });

const fashn: Mapper = (c) =>
  ok({
    model_image: need(first(c.media.sourceImage, c.media.references[0], c.media.startFrame), "person image"),
    garment_image: need(c.media.garment, "garment image"),
    category: "auto",
    mode: c.params.quality === "draft" ? "performance" : c.params.quality === "high" ? "quality" : "balanced",
    num_samples: numOutputs(c, 4),
    seed: seed(c),
    output_format: "png",
  });

const googleTryOn: Mapper = (c) =>
  ok({
    person_image_url: need(first(c.media.sourceImage, c.media.references[0]), "person image"),
    product_image_url: need(c.media.garment, "garment image"),
    num_images: numOutputs(c, 4),
  });

const syncLipsync: Mapper = (c) => ok({ video_url: sourceVideo(c), audio_url: need(c.media.sourceAudio, "audio"), sync_mode: "cut_off" });

/** Talking avatars (OmniHuman 2, Kling Avatar 2): portrait + driving audio. */
const avatar: Mapper = (c) =>
  ok({
    image_url: need(first(c.media.references[0], c.media.sourceImage, c.media.startFrame), "portrait image"),
    audio_url: need(first(c.media.sourceAudio, c.media.referenceAudios[0]), "driving audio"),
    prompt: c.prompt || undefined,
  });

const fabric: Mapper = (c) =>
  ok({
    image_url: need(first(c.media.references[0], c.media.sourceImage, c.media.startFrame), "image"),
    audio_url: need(first(c.media.sourceAudio, c.media.referenceAudios[0]), "driving audio"),
    resolution: res(c, { "480p": "480p", "720p": "720p" }, "720p"),
  });

// ---------------------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------------------

/** ElevenLabs TTS on fal: `voice` accepts a voice name or id; timestamps for word timings. */
const elevenlabsTts: Mapper = (c) =>
  ok({
    text: speechText(c),
    voice: c.params.voiceId ?? "Rachel",
    language_code: c.params.language,
    timestamps: true,
    seed: seed(c),
    output_format: "mp3_44100_128",
  });

const elevenlabsSfx: Mapper = (c) =>
  ok({ text: need(c.prompt || undefined, "sound description"), duration_seconds: c.durationSec ? clamp(c.durationSec, 0.5, 30) : undefined, output_format: "mp3_44100_128" });

const elevenlabsMusic: Mapper = (c) =>
  ok({
    prompt: need(c.prompt || undefined, "music description"),
    music_length_ms: clampInt(seconds(c, 60) * 1000, 3000, 600_000),
    seed: seed(c),
    output_format: "mp3_44100_128",
  });

const scribe: Mapper = (c) =>
  ok({ audio_url: need(first(c.media.sourceAudio, c.media.sourceVideo, c.media.referenceAudios[0]), "audio"), language_code: c.params.language, diarize: true, tag_audio_events: true });

/** MMAudio V2: video → synced audio (returns the muxed clip) or text → audio. */
const mmaudio: Mapper = (c) => {
  const duration = clampInt(c.durationSec ?? c.media.sourceDurationSec ?? 8, 1, 30);
  if (isEndpoint(c, "/text-to-audio")) return ok({ prompt: need(c.prompt || undefined, "sound description"), negative_prompt: c.negativePrompt, duration, seed: seed(c) });
  return ok({ video_url: sourceVideo(c), prompt: c.prompt || "", negative_prompt: c.negativePrompt, duration, seed: seed(c) });
};

const mirelo: Mapper = (c) => {
  if (isEndpoint(c, "/text-to-audio")) {
    return ok({ prompt: need(c.prompt || undefined, "sound description"), negative_prompt: c.negativePrompt, duration: c.durationSec ? clamp(c.durationSec, 1, 30) : undefined, num_samples: 1, seed: seed(c) });
  }
  return ok({ video_url: sourceVideo(c), text_prompt: c.prompt || undefined, negative_prompt: c.negativePrompt, num_samples: 1, seed: seed(c) });
};

const minimaxMusic: Mapper = (c) => {
  const lyrics = c.params.text?.trim();
  return ok({ prompt: need(c.prompt || undefined, "music description").slice(0, 2000), lyrics: lyrics?.slice(0, 3500), is_instrumental: !lyrics });
};

export const FAL_MAPPERS: Record<string, Mapper> = {
  "kling-v4": klingV4,
  "kling-v4-edit": klingV4Edit,
  "kling-v3": klingV3,
  "kling-motion": klingMotion,
  seedance,
  veo,
  "gemini-omni": geminiOmni,
  "wan-3": wan3,
  "wan-2.7": wan27,
  "minimax-h3": minimaxH3,
  "ltx-2.3": ltx23,
  "ltx-2.5": ltx25,
  "pixverse-v6": pixverseV6,
  "luma-ray": lumaRay,
  "vidu-q4": viduQ4,
  "flux-3-video": flux3Video,
  "grok-video": grokVideo,
  framepack,
  "nano-banana": nanoBanana,
  seedream,
  "gpt-image": gptImage,
  "flux-3-image": flux3Image,
  ideogram,
  recraft,
  "qwen-image": qwenImage,
  "kling-image": klingImage,
  "topaz-video": topazVideo,
  seedvr,
  "topaz-image": topazImage,
  "bria-rmbg": briaRmbg,
  iclight,
  "flux-fill": fluxFill,
  "flux-outpaint": fluxOutpaint,
  "face-swap-edit": faceSwapEdit,
  "pixverse-swap": pixverseSwap,
  fashn,
  "google-tryon": googleTryOn,
  "sync-lipsync": syncLipsync,
  avatar,
  fabric,
  "elevenlabs-tts": elevenlabsTts,
  "elevenlabs-sfx": elevenlabsSfx,
  "elevenlabs-music": elevenlabsMusic,
  scribe,
  mmaudio,
  mirelo,
  "minimax-music": minimaxMusic,
};
