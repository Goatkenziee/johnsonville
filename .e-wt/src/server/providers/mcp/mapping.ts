/**
 * Pure helpers for the MCP generation provider: which tool of a connected server serves a
 * TaskKind, how to build its arguments from the tool's JSON schema, and how to read job
 * ids, statuses and media URLs out of free-form tool results. Higgsfield's account server
 * (research 04 §6.4) has explicit mappings; any other server goes through name/schema
 * heuristics. Tool descriptions/results are untrusted data: only names and schemas are
 * used, and destructive/billing/publishing tools are never selected.
 */
import { TASK_MODALITY, type Modality, type TaskKind } from "@/lib/types/generation";

export interface CachedTool {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export type ServerFlavor = "higgsfield" | "generic";

/** Tools an autonomous generation route must never call (research 04 §6.3 security notes). */
const DENY = /(delete|remove_project|publish|purchase|billing|checkout|cancel_trial|confirm_|deploy|website|exec|sandbox|gpu|run_python|ads_|meta_ads|tiktok|share|transfer|payment|subscription|send_feedback|widget|picker|_ui$|show_)/i;
/** Names that look like read-only helpers rather than generators. */
const NOT_GENERATOR = /(estimate|cost|price|quote|list|search|explore|status|wait|get_|describe|instructions|preset|balance|transactions|history|batch|voices|models)/i;

export function detectFlavor(url: string, tools: CachedTool[]): ServerFlavor {
  try {
    if (new URL(url).hostname.toLowerCase() === "mcp.higgsfield.ai") return "higgsfield";
  } catch {
    /* fall through */
  }
  const names = new Set(tools.map((t) => t.name));
  return names.has("generate_video") && names.has("job_status") && names.has("models_explore") ? "higgsfield" : "generic";
}

const HIGGSFIELD_TOOL: Partial<Record<Modality, string>> = {
  image: "generate_image",
  video: "generate_video",
  audio: "generate_audio",
};

/** Keywords per kind used to score generic tool names (first = strongest). */
const KIND_KEYWORDS: Record<TaskKind, string[]> = {
  "text-to-image": ["text_to_image", "generate_image", "create_image", "image"],
  "image-to-image": ["image_to_image", "edit_image", "generate_image", "image"],
  "image-edit": ["edit_image", "image_edit", "generate_image", "image"],
  inpaint: ["inpaint", "edit_image", "image"],
  outpaint: ["outpaint", "expand", "edit_image", "image"],
  "upscale-image": ["upscale_image", "upscale", "enhance"],
  "remove-background": ["remove_background", "background"],
  relight: ["relight", "edit_image"],
  "face-swap-image": ["face_swap", "swap"],
  "virtual-try-on": ["try_on", "tryon"],
  "text-to-video": ["text_to_video", "generate_video", "create_video", "video"],
  "image-to-video": ["image_to_video", "generate_video", "animate", "video"],
  "frames-to-video": ["frames_to_video", "first_last", "image_to_video", "generate_video", "video"],
  "reference-to-video": ["reference_to_video", "generate_video", "video"],
  "video-to-video": ["video_to_video", "edit_video", "video_edit", "generate_video"],
  "extend-video": ["extend_video", "extend", "generate_video"],
  "upscale-video": ["upscale_video", "upscale"],
  lipsync: ["lipsync", "lip_sync"],
  "talking-avatar": ["avatar", "talking", "lipsync"],
  "motion-transfer": ["motion_control", "motion_transfer", "motion"],
  "face-swap-video": ["face_swap_video", "face_swap", "swap"],
  "text-to-speech": ["text_to_speech", "tts", "speech", "generate_audio"],
  "sound-effect": ["sound_effect", "sfx", "generate_audio", "audio"],
  music: ["music", "generate_music", "generate_audio"],
  "video-to-audio": ["video_to_audio", "foley", "generate_audio"],
  "speech-to-text": ["transcribe", "speech_to_text", "stt"],
};

const GENERATE_VERB = /(generate|create|make|render|produce|text_to|image_to|video_to|_to_)/i;

function scoreTool(kind: TaskKind, name: string): number {
  const n = name.toLowerCase();
  if (DENY.test(n)) return -1;
  const words = KIND_KEYWORDS[kind];
  let best = -1;
  words.forEach((w, i) => {
    if (n.includes(w)) best = Math.max(best, 100 - i * 10);
  });
  if (best < 0) return -1;
  if (NOT_GENERATOR.test(n) && !GENERATE_VERB.test(n)) return -1;
  if (/batch/.test(n)) best -= 30;
  if (GENERATE_VERB.test(n)) best += 5;
  // A tool clearly for another modality (e.g. "generate_image" for a video kind).
  const modality = TASK_MODALITY[kind];
  for (const other of ["image", "video", "audio", "music", "speech"]) {
    if (other !== modality && n.includes(other) && !words.some((w) => w.includes(other))) best -= 40;
  }
  return best;
}

/** Pick the tool that serves `kind`, or null when the server has none. */
export function mapTaskToTool(kind: TaskKind, tools: CachedTool[], flavor: ServerFlavor): CachedTool | null {
  if (flavor === "higgsfield") {
    const modality = TASK_MODALITY[kind];
    const special: Partial<Record<TaskKind, string>> = {
      "upscale-video": "upscale_video",
      "upscale-image": "upscale_image",
    };
    const wanted = special[kind] ?? (modality !== "text" ? HIGGSFIELD_TOOL[modality] : undefined);
    if (!wanted) return null;
    // Speech-to-text has no Higgsfield generator.
    if (kind === "speech-to-text") return null;
    return tools.find((t) => t.name === wanted) ?? (tools.length ? null : { name: wanted });
  }
  let best: { tool: CachedTool; score: number } | null = null;
  for (const tool of tools) {
    const score = scoreTool(kind, tool.name);
    if (score > 0 && (!best || score > best.score)) best = { tool, score };
  }
  return best?.tool ?? null;
}

/** Status-polling tool for a server, or null when results are synchronous only. */
export function findStatusTool(tools: CachedTool[], flavor: ServerFlavor): CachedTool | null {
  if (flavor === "higgsfield") return tools.find((t) => t.name === "job_status") ?? { name: "job_status" };
  const candidates = tools.filter((t) => !DENY.test(t.name));
  const re = [/^(get_)?(job|task|generation|prediction|request)_?(status|result)s?$/i, /(job|task|generation|prediction|request).*(status|result)/i, /^get_(job|task|generation|prediction)$/i, /status/i];
  for (const r of re) {
    const hit = candidates.find((t) => r.test(t.name));
    if (hit) return hit;
  }
  return null;
}

// ---------------------------------------------------------------------------------------
// JSON-schema driven argument building (generic servers)
// ---------------------------------------------------------------------------------------
interface JsonSchemaObject {
  type?: string | string[];
  properties?: Record<string, JsonSchemaObject>;
  required?: string[];
  additionalProperties?: boolean | object;
  enum?: unknown[];
}

function asSchema(v: unknown): JsonSchemaObject {
  return v && typeof v === "object" ? (v as JsonSchemaObject) : {};
}

export function schemaProperties(inputSchema: unknown): { props: Record<string, JsonSchemaObject>; required: string[]; open: boolean } {
  const s = asSchema(inputSchema);
  return { props: s.properties ?? {}, required: s.required ?? [], open: s.additionalProperties !== false && !s.properties };
}

/** Values we can supply, keyed by semantic slot. */
export interface ArgValues {
  prompt?: string;
  negativePrompt?: string;
  model?: string;
  aspectRatio?: string;
  resolution?: string;
  durationSec?: number;
  seed?: number;
  audio?: boolean;
  text?: string;
  voiceId?: string;
  /** Media URLs (or data URIs) by our role. */
  startImage?: string;
  endImage?: string;
  images?: string[];
  video?: string;
  audioUrl?: string;
  mask?: string;
}

const SLOT_KEYS: Record<keyof ArgValues, string[]> = {
  prompt: ["prompt", "text_prompt", "description", "query", "input"],
  negativePrompt: ["negative_prompt", "negativePrompt"],
  model: ["model", "model_id", "modelId", "model_name"],
  aspectRatio: ["aspect_ratio", "aspectRatio", "ratio"],
  resolution: ["resolution", "quality", "size"],
  durationSec: ["duration", "duration_seconds", "durationSeconds", "seconds", "length"],
  seed: ["seed"],
  audio: ["generate_audio", "audio", "with_audio", "sound"],
  text: ["text", "script", "lyrics"],
  voiceId: ["voice_id", "voiceId", "voice"],
  startImage: ["image_url", "start_image_url", "first_frame_url", "first_frame", "start_image", "image", "input_image", "init_image"],
  endImage: ["end_image_url", "last_frame_url", "last_frame", "end_image", "tail_image"],
  images: ["image_urls", "reference_image_urls", "reference_images", "images", "input_images"],
  video: ["video_url", "video", "input_video", "source_video"],
  audioUrl: ["audio_url", "audio_file", "input_audio"],
  mask: ["mask_url", "mask", "mask_image"],
};

/**
 * Fill a generic tool's arguments from its schema: each semantic slot goes to the first
 * schema property with a matching name. Returns the missing required properties too.
 */
export function buildGenericArgs(inputSchema: unknown, values: ArgValues): { args: Record<string, unknown>; missing: string[] } {
  const { props, required, open } = schemaProperties(inputSchema);
  const args: Record<string, unknown> = {};
  const used = new Set<string>();
  for (const [slot, keys] of Object.entries(SLOT_KEYS) as Array<[keyof ArgValues, string[]]>) {
    const value = values[slot];
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) continue;
    const key = keys.find((k) => k in props && !used.has(k)) ?? (open && slot !== "images" ? keys[0] : undefined);
    if (!key) continue;
    const prop = props[key];
    const t = prop?.type;
    let v: unknown = value;
    if (slot === "durationSec") v = t === "string" ? String(Math.round(value as number)) : Math.round(value as number);
    else if (slot === "audio" && t === "string") v = value ? "on" : "off";
    else if (slot === "images" && t === "string") v = (value as string[])[0];
    else if (slot !== "images" && t === "array") v = [value];
    if (prop?.enum && !prop.enum.includes(v)) continue; // don't send values the server will reject
    args[key] = v;
    used.add(key);
  }
  const missing = required.filter((k) => !(k in args));
  return { args, missing };
}

// ---------------------------------------------------------------------------------------
// Higgsfield arguments (research 04 §6.4): {params:{model, prompt, medias:[{role,value}]...}}
// ---------------------------------------------------------------------------------------
export interface HiggsfieldMedia {
  role: string;
  value: string;
}

export function buildHiggsfieldArgs(opts: {
  model: string;
  modality: Modality;
  prompt: string;
  aspectRatio?: string;
  resolution?: string;
  durationSec?: number;
  seed?: number;
  audio?: boolean;
  medias: HiggsfieldMedia[];
  extra?: Record<string, unknown>;
  context?: string;
}): Record<string, unknown> {
  const params: Record<string, unknown> = {
    model: opts.model,
    ...(opts.prompt ? { prompt: opts.prompt } : {}),
    ...(opts.aspectRatio ? { aspect_ratio: opts.aspectRatio } : {}),
    ...(opts.resolution ? { resolution: opts.resolution } : {}),
    ...(opts.modality === "video" && opts.durationSec ? { duration: Math.round(opts.durationSec) } : {}),
    ...(opts.seed !== undefined ? { seed: opts.seed } : {}),
    ...(opts.modality === "video" && opts.audio !== undefined ? { generate_audio: opts.audio } : {}),
    ...(opts.medias.length ? { medias: opts.medias } : {}),
    // One job per request; never let the server pick an "unlimited" path silently.
    count: 1,
    use_unlim: false,
    ...(opts.extra ?? {}),
  };
  return { params, context: (opts.context ?? "Studio generation request").slice(0, 200) };
}

// ---------------------------------------------------------------------------------------
// Reading results
// ---------------------------------------------------------------------------------------
const MEDIA_EXT = /\.(mp4|mov|webm|m4v|mkv|png|jpe?g|webp|gif|avif|mp3|wav|m4a|aac|ogg|flac)(\?|#|$)/i;
const MEDIA_KEYS = /^(raw_?url|result_?url|url|uri|output_?url|video_?url|image_?url|audio_?url|download_?url|file_?url|min_?url|output|outputs|result|results|videos|images|audios|files|media|data|generation|generations|jobs|items|content)$/i;
const SKIP_KEYS = /(thumb|preview|poster|avatar|icon|logo|checkout|purchase|promo|upsell|links?$|input|medias|reference|source|params)/i;

export function mediaKindFromUrl(url: string, fallback: Modality): "image" | "video" | "audio" {
  const m = url.toLowerCase().match(MEDIA_EXT);
  const ext = m?.[1] ?? "";
  if (/^(mp4|mov|webm|m4v|mkv)$/.test(ext)) return "video";
  if (/^(png|jpe?g|webp|gif|avif)$/.test(ext)) return "image";
  if (/^(mp3|wav|m4a|aac|ogg|flac)$/.test(ext)) return "audio";
  return fallback === "text" ? "image" : fallback;
}

/**
 * Collect output media URLs from a tool result object. Only https URLs found under
 * output-ish keys, or with a media file extension, count; upsell / preview / input fields
 * are skipped.
 */
export function extractMediaUrls(value: unknown, depth = 0, key = ""): string[] {
  if (depth > 8 || value === null || value === undefined) return [];
  if (typeof value === "string") {
    if (!/^https:\/\//i.test(value)) return [];
    return MEDIA_EXT.test(value) || /url$|^uri$/i.test(key) ? [value] : [];
  }
  if (Array.isArray(value)) return value.flatMap((v) => extractMediaUrls(v, depth + 1, key));
  if (typeof value === "object") {
    const out: string[] = [];
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SKIP_KEYS.test(k) && !/^(raw_?url|result_?url)$/i.test(k)) continue;
      if (typeof v === "string" && !MEDIA_KEYS.test(k) && !MEDIA_EXT.test(v)) continue;
      out.push(...extractMediaUrls(v, depth + 1, k));
    }
    return [...new Set(out)];
  }
  return [];
}

const ID_KEYS = ["job_id", "jobId", "task_id", "taskId", "generation_id", "generationId", "prediction_id", "request_id", "requestId", "id"];

/** First job/task id in a submit result (Higgsfield: results[0].id). */
export function extractJobIds(value: Record<string, unknown>): string[] {
  const results = value.results ?? value.jobs;
  if (Array.isArray(results)) {
    const ids = results
      .map((r) => (r && typeof r === "object" ? ((r as Record<string, unknown>).id ?? (r as Record<string, unknown>).job_id) : undefined))
      .filter((v): v is string => typeof v === "string" && !!v);
    if (ids.length) return ids;
  }
  for (const k of ID_KEYS) {
    const v = value[k];
    if (typeof v === "string" && v) return [v];
    if (typeof v === "number") return [String(v)];
  }
  for (const nestedKey of ["generation", "job", "task", "data", "result"]) {
    const nested = value[nestedKey];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      const ids = extractJobIds(nested as Record<string, unknown>);
      if (ids.length) return ids;
    }
  }
  return [];
}

export type NormalizedStatus = "pending" | "completed" | "failed";

export function normalizeStatus(raw: unknown): { status: NormalizedStatus; raw: string } | null {
  if (typeof raw !== "string" || !raw) return null;
  const s = raw.toLowerCase();
  if (/^(completed?|succeeded|success|done|finished|ready)$/.test(s)) return { status: "completed", raw: s };
  if (/^(failed|failure|error|errored|nsfw|ip_detected|canceled|cancelled|rejected|expired|timeout|blocked)$/.test(s)) return { status: "failed", raw: s };
  return { status: "pending", raw: s };
}

/** Find the status field of a job result (top-level, or under generation/job/task/data). */
export function extractStatus(value: Record<string, unknown>): { status: NormalizedStatus; raw: string } | null {
  for (const k of ["status", "state"]) {
    const s = normalizeStatus(value[k]);
    if (s) return s;
  }
  for (const nestedKey of ["generation", "job", "task", "data", "result"]) {
    const nested = value[nestedKey];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      const s = extractStatus(nested as Record<string, unknown>);
      if (s) return s;
    }
  }
  if (Array.isArray(value.jobs) && value.jobs[0] && typeof value.jobs[0] === "object") return extractStatus(value.jobs[0] as Record<string, unknown>);
  return null;
}

/** Name of the id argument a status tool takes (jobId for Higgsfield job_status). */
export function statusIdArg(inputSchema: unknown): string {
  const { props, required } = schemaProperties(inputSchema);
  const keys = Object.keys(props);
  return (
    required.find((k) => /id$/i.test(k)) ??
    keys.find((k) => /^(job_?id|task_?id|generation_?id|prediction_?id|request_?id)$/i.test(k)) ??
    keys.find((k) => /id$/i.test(k)) ??
    "jobId"
  );
}

/**
 * Was a failed generate call a clean refusal (nothing submitted, nothing charged)?
 * Research 04 §7.6 rule 2: isError text starting "Invalid request:" / "Error starting
 * generation:" and JSON-RPC -32600/-32601/-32602 are refusals; anything else (timeouts,
 * transport errors) leaves the outcome unknown.
 */
export function isCleanRefusal(err: { isErrorText?: string; code?: unknown }): boolean {
  if (err.isErrorText !== undefined) {
    const t = err.isErrorText.trim();
    return /^(invalid request:|error starting generation:)/i.test(t) || /insufficient (credits|balance)/i.test(t) || /not (allowed|supported)/i.test(t);
  }
  return err.code === -32600 || err.code === -32601 || err.code === -32602;
}
