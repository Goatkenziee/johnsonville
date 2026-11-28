import "server-only";
/**
 * Request validation for createGeneration: model capability normalization (snap to the
 * nearest supported duration / aspect / resolution instead of rejecting), input ownership
 * and per-task input requirements.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/server/db";
import { generations, projects, type AssetRow } from "@/server/db/schema";
import { getAssets } from "@/server/assets";
import { HttpError, badRequest } from "@/server/http";
import type { ModelDef } from "@/lib/models/types";
import {
  RESOLUTIONS,
  type AspectRatio,
  type GenerationParams,
  type InputRef,
  type InputRole,
  type Resolution,
  type TaskKind,
} from "@/lib/types/generation";

const ASPECT_VALUE: Record<AspectRatio, number> = {
  "21:9": 21 / 9,
  "16:9": 16 / 9,
  "3:2": 1.5,
  "4:3": 4 / 3,
  "5:4": 1.25,
  "1:1": 1,
  "4:5": 0.8,
  "3:4": 0.75,
  "2:3": 2 / 3,
  "9:16": 9 / 16,
};

function nearestAspect(want: AspectRatio, allowed: AspectRatio[]): AspectRatio {
  let best = allowed[0]!;
  let diff = Infinity;
  for (const a of allowed) {
    const d = Math.abs(Math.log(ASPECT_VALUE[a] / ASPECT_VALUE[want]));
    if (d < diff) {
      diff = d;
      best = a;
    }
  }
  return best;
}

function nearestResolution(want: Resolution, allowed: Resolution[]): Resolution {
  const rank = (r: Resolution) => RESOLUTIONS.indexOf(r);
  let best = allowed[0]!;
  let diff = Infinity;
  for (const r of allowed) {
    const d = Math.abs(rank(r) - rank(want));
    if (d < diff) {
      diff = d;
      best = r;
    }
  }
  return best;
}

/**
 * Fit params to the model's capabilities. Out-of-range values are snapped to the nearest
 * supported value (so API users / the Director never fail on e.g. a 6 s request for a
 * 5/10 s model); the normalized params are what gets stored and shown.
 */
export function normalizeParams(model: ModelDef, params: GenerationParams): GenerationParams {
  const caps = model.capabilities;
  const out: GenerationParams = { ...params };
  if (out.prompt !== undefined) out.prompt = out.prompt.trim();
  if (out.aspectRatio && caps.aspectRatios?.length && !caps.aspectRatios.includes(out.aspectRatio)) {
    out.aspectRatio = nearestAspect(out.aspectRatio, caps.aspectRatios);
  }
  if (out.resolution && caps.resolutions?.length && !caps.resolutions.includes(out.resolution)) {
    out.resolution = nearestResolution(out.resolution, caps.resolutions);
  }
  if (out.durationSec !== undefined) {
    let d = out.durationSec;
    if (caps.maxDurationSec) d = Math.min(d, caps.maxDurationSec);
    if (caps.durations?.length) {
      d = caps.durations.reduce((best, v) => (Math.abs(v - d) < Math.abs(best - d) ? v : best), caps.durations[0]!);
    }
    out.durationSec = d;
  }
  if (out.numOutputs !== undefined && caps.maxOutputs) out.numOutputs = Math.min(out.numOutputs, caps.maxOutputs);
  if (out.scale !== undefined && caps.maxScale) out.scale = Math.min(out.scale, caps.maxScale);
  if (out.negativePrompt !== undefined) out.negativePrompt = out.negativePrompt.trim() || undefined;
  return out;
}

/** Which asset kinds may fill each role. */
const ROLE_KINDS: Record<InputRole, Array<AssetRow["kind"]>> = {
  reference: ["image", "video", "audio"],
  start_frame: ["image"],
  end_frame: ["image"],
  source_image: ["image"],
  source_video: ["video"],
  source_audio: ["audio", "video"],
  mask: ["image"],
  face: ["image"],
  style: ["image"],
  garment: ["image"],
  driving_video: ["video"],
};

type Requirement = { roles: InputRole[]; label: string };

const IMG_SOURCE: InputRole[] = ["source_image", "start_frame", "reference"];

/** Inputs each task needs (each requirement = at least one input in any of the roles). */
const REQUIREMENTS: Partial<Record<TaskKind, Requirement[]>> = {
  "image-to-image": [{ roles: [...IMG_SOURCE, "style"], label: "a source image" }],
  "image-edit": [{ roles: [...IMG_SOURCE, "style", "face"], label: "at least one image" }],
  inpaint: [{ roles: IMG_SOURCE, label: "a source image" }],
  outpaint: [{ roles: IMG_SOURCE, label: "a source image" }],
  "upscale-image": [{ roles: IMG_SOURCE, label: "a source image" }],
  "remove-background": [{ roles: IMG_SOURCE, label: "a source image" }],
  relight: [{ roles: IMG_SOURCE, label: "a source image" }],
  "face-swap-image": [
    { roles: IMG_SOURCE, label: "a source image" },
    { roles: ["face"], label: "a face image (role \"face\")" },
  ],
  "virtual-try-on": [
    { roles: IMG_SOURCE, label: "a person image" },
    { roles: ["garment"], label: "a garment image (role \"garment\")" },
  ],
  "image-to-video": [{ roles: ["start_frame", "source_image", "reference"], label: "a start frame" }],
  "frames-to-video": [{ roles: ["start_frame", "source_image"], label: "a start frame" }],
  "reference-to-video": [{ roles: ["reference", "start_frame", "face", "style"], label: "a reference image" }],
  "video-to-video": [{ roles: ["source_video"], label: "a source video" }],
  "extend-video": [{ roles: ["source_video"], label: "a source video" }],
  "upscale-video": [{ roles: ["source_video"], label: "a source video" }],
  lipsync: [{ roles: ["source_video", "source_image", "start_frame", "reference"], label: "a source video or image" }],
  "talking-avatar": [{ roles: ["source_image", "reference", "start_frame", "face"], label: "a portrait image" }],
  "motion-transfer": [
    { roles: ["source_image", "reference", "start_frame", "face"], label: "a character image" },
    { roles: ["driving_video", "source_video"], label: "a driving video" },
  ],
  "face-swap-video": [
    { roles: ["source_video"], label: "a source video" },
    { roles: ["face", "reference", "source_image"], label: "a face image" },
  ],
  "video-to-audio": [{ roles: ["source_video"], label: "a source video" }],
  "speech-to-text": [{ roles: ["source_audio", "source_video", "reference"], label: "an audio or video input" }],
};

/**
 * Load and authorize input assets: each must exist, belong to the user (or be public /
 * a system asset) and have a kind compatible with its role. Then check the task's
 * required inputs. Returns the asset rows keyed by id.
 */
export async function validateInputs(
  userId: string,
  model: ModelDef,
  kind: TaskKind,
  inputs: InputRef[],
  params: GenerationParams,
): Promise<Map<string, AssetRow>> {
  const rows = await getAssets([...new Set(inputs.map((i) => i.assetId))]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const input of inputs) {
    const asset = byId.get(input.assetId);
    // Same message for "missing" and "not yours" so ids can't be probed.
    if (!asset || (asset.userId !== null && asset.userId !== userId && !asset.isPublic)) {
      throw new HttpError(404, `Input asset ${input.assetId} not found`, "input_not_found");
    }
    if (!ROLE_KINDS[input.role].includes(asset.kind)) {
      throw badRequest(`Input ${input.assetId} is a ${asset.kind} and cannot be used as ${input.role}`);
    }
  }

  const present = (roles: InputRole[]) => inputs.some((i) => roles.includes(i.role));
  for (const req of REQUIREMENTS[kind] ?? []) {
    if (!present(req.roles)) throw badRequest(`${kind} needs ${req.label} (inputs with role ${req.roles.join(" | ")})`);
  }
  if (kind === "face-swap-image" || kind === "virtual-try-on") {
    // The swapped-in element and the target must be different inputs.
    const target = inputs.find((i) => IMG_SOURCE.includes(i.role));
    const element = inputs.find((i) => i.role === (kind === "face-swap-image" ? "face" : "garment"));
    if (target && element && target.assetId === element.assetId && inputs.length < 3) {
      throw badRequest(`${kind} needs two different images`);
    }
  }
  if (kind === "lipsync" || kind === "talking-avatar") {
    const hasAudio = inputs.some((i) => i.role === "source_audio") || !!params.text?.trim();
    const videoWithSound = inputs.some((i) => i.role === "source_video" && byId.get(i.assetId)?.hasAudio !== false);
    if (!hasAudio && !(kind === "lipsync" && videoWithSound)) {
      throw badRequest(`${kind} needs driving audio (an input with role source_audio) or params.text`);
    }
  }

  const maxRefs = model.capabilities.maxReferenceImages;
  if (maxRefs !== undefined) {
    const refs = inputs.filter((i) => i.role === "reference" && byId.get(i.assetId)?.kind === "image").length;
    if (refs > maxRefs) throw badRequest(`${model.name} accepts at most ${maxRefs} reference image${maxRefs === 1 ? "" : "s"}`);
  }
  if (inputs.some((i) => i.role === "end_frame") && model.capabilities.supportsEndFrame === false) {
    throw badRequest(`${model.name} does not support an end frame`);
  }
  return byId;
}

/** Text requirements: prompts for generative tasks, text for speech. */
export function validatePrompt(kind: TaskKind, prompt: string, params: GenerationParams): void {
  if ((kind === "text-to-image" || kind === "text-to-video") && !prompt.trim()) {
    throw badRequest(`${kind} needs a prompt`);
  }
  if (kind === "text-to-speech" && !(params.text?.trim() || prompt.trim())) {
    throw badRequest("text-to-speech needs params.text");
  }
}

export async function assertProjectOwner(userId: string, projectId: string): Promise<void> {
  const [row] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  if (!row) throw new HttpError(404, "Project not found", "project_not_found");
}

export async function assertParentVisible(userId: string, parentId: string): Promise<void> {
  const [row] = await db
    .select({ userId: generations.userId, isPublic: generations.isPublic })
    .from(generations)
    .where(eq(generations.id, parentId))
    .limit(1);
  if (!row || (row.userId !== userId && !row.isPublic)) throw new HttpError(404, "Parent generation not found", "parent_not_found");
}
