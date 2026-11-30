/**
 * ComfyUI API-format workflow helpers (pure, no I/O). Workflows are parameterised by node
 * `_meta.title` (PROMPT_POSITIVE, INPUT_START_IMAGE, LATENT_VIDEO, ...) rather than numeric
 * node ids, so a user can re-export a tweaked workflow from the ComfyUI UI and keep the
 * titles. Exported for tests.
 */
import wan22Flf2v from "./workflows/wan22-flf2v.json";
import ltxvI2v from "./workflows/ltxv-i2v.json";

export interface ApiNode {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: { title?: string };
}
export type ApiWorkflow = Record<string, ApiNode>;

export interface WorkflowTemplate {
  id: string;
  label: string;
  workflow: ApiWorkflow;
  fps: number;
  /** Frame count rule: frames = n * step + 1. */
  frameStep: number;
  maxFrames: number;
  /** Width / height multiple. */
  multiple: number;
  /** Long edge in px for 720p output. */
  longEdge720: number;
  requiresStart: boolean;
}

export const WORKFLOWS: Record<string, WorkflowTemplate> = {
  "wan22-flf2v": {
    id: "wan22-flf2v",
    label: "Wan 2.2 14B first/last frame to video",
    workflow: wan22Flf2v as ApiWorkflow,
    fps: 16,
    frameStep: 4,
    maxFrames: 121,
    multiple: 16,
    longEdge720: 1280,
    requiresStart: false,
  },
  "ltxv-i2v": {
    id: "ltxv-i2v",
    label: "LTX-Video image to video",
    workflow: ltxvI2v as ApiWorkflow,
    fps: 24,
    frameStep: 8,
    maxFrames: 257,
    multiple: 32,
    longEdge720: 1216,
    requiresStart: true,
  },
};

export function cloneWorkflow(wf: ApiWorkflow): ApiWorkflow {
  return structuredClone(wf);
}

export function findByTitle(wf: ApiWorkflow, title: string): Array<[string, ApiNode]> {
  return Object.entries(wf).filter(([, n]) => n._meta?.title === title);
}

/** Merge input patches into every node with the given title. Returns titles that matched nothing. */
export function setInputsByTitle(wf: ApiWorkflow, byTitle: Record<string, Record<string, unknown>>): string[] {
  const missing: string[] = [];
  for (const [title, patch] of Object.entries(byTitle)) {
    const nodes = findByTitle(wf, title);
    if (!nodes.length) missing.push(title);
    for (const [, node] of nodes) Object.assign(node.inputs, patch);
  }
  return missing;
}

/** Remove a titled node and every input link that points to it (for optional inputs). */
export function removeByTitle(wf: ApiWorkflow, title: string): void {
  for (const [id] of findByTitle(wf, title)) {
    delete wf[id];
    for (const node of Object.values(wf)) {
      for (const [k, v] of Object.entries(node.inputs)) {
        if (Array.isArray(v) && v.length === 2 && v[0] === id) delete node.inputs[k];
      }
    }
  }
}

const ASPECT: Record<string, number> = { "21:9": 21 / 9, "16:9": 16 / 9, "3:2": 1.5, "4:3": 4 / 3, "5:4": 1.25, "1:1": 1, "4:5": 0.8, "3:4": 0.75, "2:3": 2 / 3, "9:16": 9 / 16 };

export function videoDims(t: WorkflowTemplate, aspect: string | undefined, resolution: string | undefined): { width: number; height: number } {
  const r = ASPECT[aspect ?? "16:9"] ?? 16 / 9;
  const scale = resolution === "480p" ? 2 / 3 : resolution === "1080p" ? 1.5 : 1;
  const long = t.longEdge720 * scale;
  const snap = (v: number) => Math.max(t.multiple, Math.round(v / t.multiple) * t.multiple);
  return r >= 1 ? { width: snap(long), height: snap(long / r) } : { width: snap(long * r), height: snap(long) };
}

export function frameCount(t: WorkflowTemplate, durationSec: number | undefined): number {
  const raw = Math.round((durationSec ?? 5) * t.fps);
  const n = Math.max(1, Math.round(raw / t.frameStep));
  return Math.min(t.maxFrames, n * t.frameStep + 1);
}

export interface WorkflowParams {
  prompt: string;
  negativePrompt?: string;
  seed: number;
  aspectRatio?: string;
  resolution?: string;
  durationSec?: number;
  steps?: number;
  /** Uploaded ComfyUI input file names. */
  startImage?: string;
  endImage?: string;
  filenamePrefix: string;
}

/** Fill a template with request parameters. Throws when a required image is missing. */
export function buildWorkflow(t: WorkflowTemplate, p: WorkflowParams): ApiWorkflow {
  if (t.requiresStart && !p.startImage) throw new Error(`${t.label} needs a start frame image`);
  const wf = cloneWorkflow(t.workflow);
  const { width, height } = videoDims(t, p.aspectRatio, p.resolution);
  const patches: Record<string, Record<string, unknown>> = {
    PROMPT_POSITIVE: { text: p.prompt },
    LATENT_VIDEO: { width, height, length: frameCount(t, p.durationSec) },
    SAVE_VIDEO: { filename_prefix: p.filenamePrefix },
  };
  if (p.negativePrompt) patches.PROMPT_NEGATIVE = { text: p.negativePrompt };
  if (p.startImage) patches.INPUT_START_IMAGE = { image: p.startImage };
  if (p.endImage) patches.INPUT_END_IMAGE = { image: p.endImage };
  setInputsByTitle(wf, patches);
  // Seeds / steps live on different sampler nodes per workflow.
  for (const node of Object.values(wf)) {
    if (node.class_type === "KSampler" && "seed" in node.inputs) {
      node.inputs.seed = p.seed;
      if (p.steps) node.inputs.steps = p.steps;
    }
    if (node.class_type === "KSamplerAdvanced" && "noise_seed" in node.inputs) node.inputs.noise_seed = p.seed;
  }
  if (!p.startImage) removeByTitle(wf, "INPUT_START_IMAGE");
  if (!p.endImage) removeByTitle(wf, "INPUT_END_IMAGE");
  return wf;
}

export interface FileRef {
  filename: string;
  subfolder: string;
  type: string;
}

/** Collect every {filename, subfolder, type} entry from a history entry's outputs. */
export function collectOutputFiles(outputs: Record<string, Record<string, unknown>> | undefined): Array<FileRef & { key: string }> {
  const files: Array<FileRef & { key: string }> = [];
  for (const out of Object.values(outputs ?? {})) {
    for (const [key, value] of Object.entries(out)) {
      if (!Array.isArray(value)) continue;
      for (const item of value) {
        if (item && typeof item === "object" && typeof (item as FileRef).filename === "string") {
          const f = item as FileRef;
          if (f.type === "temp") continue; // previews
          files.push({ filename: f.filename, subfolder: f.subfolder ?? "", type: f.type ?? "output", key });
        }
      }
    }
  }
  return files;
}
