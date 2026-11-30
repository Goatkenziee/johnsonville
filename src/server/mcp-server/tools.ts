import "server-only";
import { z, ZodError } from "zod";
import type { createMcpHandler } from "mcp-handler";
import { getModel, listModels } from "@/lib/models";
import type { ModelDef } from "@/lib/models";
import { ALL_PRESETS, APPS } from "@/lib/presets";
import { ASPECT_RATIOS, RESOLUTIONS, TASK_KINDS, type GenerationDTO, type InputRef, type TaskKind } from "@/lib/types/generation";
import { PRODUCTION_FORMATS, PRODUCTION_MODES, QUALITY_TIERS } from "@/lib/director/schema";
import type { ProductionStateDTO } from "@/lib/api/types";
import { InsufficientCreditsError } from "@/server/credits";
import { HttpError } from "@/server/http";
import { env } from "@/server/env";
import { createGeneration, estimateGenerationCost, getGenerationDTO, listGenerations } from "@/server/generation";
import { listModelSummaries } from "@/server/generation/catalog";
import { createProduction, getProductionState, pauseProduction, resumeProduction, steerProduction, stopProduction } from "@/server/director";

/** The SDK's McpServer type, taken from mcp-handler (the SDK v2 server package is its peer, not ours). */
export type McpServer = Parameters<Parameters<typeof createMcpHandler>[0]>[0];

/** Identity the auth wrapper attaches (`AuthInfo.extra`). */
export interface McpPrincipal {
  userId: string;
  keyId: string;
  role: string;
}

type ToolCtx = { http?: { authInfo?: { extra?: Record<string, unknown> } } };
type ContentBlock =
  | { type: "text"; text: string }
  | { type: "resource_link"; uri: string; name: string; mimeType?: string; title?: string };
interface ToolResult {
  [key: string]: unknown;
  content: ContentBlock[];
  isError?: boolean;
}

function principalOf(ctx: ToolCtx): McpPrincipal {
  const extra = ctx.http?.authInfo?.extra;
  const userId = typeof extra?.userId === "string" ? extra.userId : null;
  if (!userId) throw new HttpError(401, "Authenticate with an API key (Authorization: Bearer evr_...)", "unauthorized");
  return { userId, keyId: String(extra?.keyId ?? ""), role: String(extra?.role ?? "user") };
}

const appUrl = () => env.APP_URL.replace(/\/$/, "");

function ok(data: unknown, links: ContentBlock[] = []): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 1) }, ...links] };
}

function toolError(err: unknown): ToolResult {
  let message: string;
  if (err instanceof InsufficientCreditsError) {
    message = `Insufficient credits: this needs ${err.required}, balance is ${err.balance}. Top up at ${appUrl()}/app/billing or add your own provider key (0 credits).`;
  } else if (err instanceof HttpError) {
    message = err.message;
  } else if (err instanceof ZodError) {
    message = `Invalid arguments: ${err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`;
  } else {
    console.error("[mcp-server] tool failed", err);
    message = "Internal error while running the tool";
  }
  return { content: [{ type: "text", text: message }], isError: true };
}

/** Wrap a handler: resolve the caller, map errors to `isError` results. */
function tool<A>(fn: (args: A, p: McpPrincipal) => Promise<ToolResult>) {
  return async (args: A, ctx: ToolCtx): Promise<ToolResult> => {
    try {
      return await fn(args, principalOf(ctx));
    } catch (err) {
      return toolError(err);
    }
  };
}

// ---------------------------------------------------------------------------
// Shaping helpers (concise payloads: agents pay for every token)
// ---------------------------------------------------------------------------

function generationSummary(g: GenerationDTO) {
  return {
    id: g.id,
    status: g.status,
    progress: g.progress,
    kind: g.kind,
    model: g.modelId,
    prompt: g.prompt,
    costCredits: g.costCredits,
    billing: g.billing,
    error: g.error,
    outputs: g.outputs.map((o) => ({
      assetId: o.id,
      kind: o.kind,
      mime: o.mime,
      url: o.url,
      width: o.width,
      height: o.height,
      durationMs: o.durationMs,
    })),
    createdAt: g.createdAt,
    completedAt: g.completedAt,
  };
}

function outputLinks(g: GenerationDTO): ContentBlock[] {
  return g.outputs.map((o, i) => ({
    type: "resource_link" as const,
    uri: o.url,
    name: `${g.id}-${i + 1}`,
    mimeType: o.mime,
    title: `${g.modelName} ${o.kind}${g.outputs.length > 1 ? ` #${i + 1}` : ""}`,
  }));
}

function productionSummary(s: ProductionStateDTO) {
  const p = s.production;
  return {
    id: p.id,
    title: p.title,
    logline: p.logline,
    status: p.status,
    statusMessage: p.statusMessage,
    mode: p.mode,
    format: p.format,
    pendingApproval: p.pendingApproval,
    currentEpisode: p.currentEpisode,
    spentCredits: p.spentCredits,
    budgetCredits: p.budgetCredits,
    lastError: p.lastError,
    watchUrl: `${appUrl()}/watch/${p.publicSlug ?? p.id}`,
    studioUrl: `${appUrl()}/app/director/${p.id}`,
    stream: s.stream,
    episodes: s.episodes.map((e) => ({
      index: e.index,
      title: e.title,
      status: e.status,
      durationMs: e.durationMs,
      videoUrl: e.render?.url ?? null,
      error: e.error,
    })),
    shots: { total: s.shots.length, ready: s.shots.filter((x) => x.status === "ready").length, failed: s.shots.filter((x) => x.status === "failed").length },
    recentMessages: s.messages.slice(-8).map((m) => ({ role: m.role, kind: m.kind, content: m.content.slice(0, 400), at: m.createdAt })),
  };
}

/** Best default model for a kind: a preferred id when it supports the kind, else the highest-quality visible model. */
export function defaultModelFor(kind: TaskKind, preferred: string[]): ModelDef {
  for (const id of preferred) {
    const m = getModel(id);
    if (m && !m.hidden && m.kinds.includes(kind)) return m;
  }
  const candidates = listModels().filter((m) => m.kinds.includes(kind));
  candidates.sort((a, b) => b.quality - a.quality || b.speed - a.speed);
  const best = candidates[0];
  if (!best) throw new HttpError(400, `No model supports ${kind}`, "unsupported_kind");
  return best;
}

function resolveModel(kind: TaskKind, modelId: string | undefined, preferred: string[]): ModelDef {
  if (!modelId) return defaultModelFor(kind, preferred);
  const m = getModel(modelId);
  if (!m) throw new HttpError(404, `Unknown model "${modelId}". Call list_models to see the catalog.`, "unknown_model");
  if (!m.kinds.includes(kind)) {
    throw new HttpError(400, `${m.name} can't do ${kind} (supports: ${m.kinds.join(", ")}). Pick another model or change the inputs.`, "unsupported_kind");
  }
  return m;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Optionally block until the generation finishes (bounded) so simple agents get the media in one call. */
async function settle(id: string, userId: string, waitSeconds: number): Promise<GenerationDTO> {
  const deadline = Date.now() + waitSeconds * 1000;
  for (;;) {
    const dto = await getGenerationDTO(id, userId);
    if (!dto) throw new HttpError(404, "Generation not found", "not_found");
    const done = dto.status === "succeeded" || dto.status === "failed" || dto.status === "canceled";
    if (done || Date.now() >= deadline) return dto;
    await sleep(Math.min(1500, Math.max(50, deadline - Date.now())));
  }
}

async function startGeneration(
  userId: string,
  body: Parameters<typeof createGeneration>[1],
  waitSeconds: number,
): Promise<ToolResult> {
  const row = await createGeneration(userId, body);
  const dto = await settle(row.id, userId, waitSeconds);
  const pending = dto.status === "queued" || dto.status === "running";
  return ok(
    {
      ...generationSummary(dto),
      ...(pending ? { next: `Still ${dto.status}. Call get_generation with id "${dto.id}" in a few seconds.` } : {}),
      viewUrl: `${appUrl()}/app/library?generation=${encodeURIComponent(dto.id)}`,
    },
    outputLinks(dto),
  );
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const waitField = z
  .number()
  .int()
  .min(0)
  .max(55)
  .default(0)
  .describe("Seconds to wait for the result before returning (0 = return immediately and poll get_generation).");
const common = {
  modelId: z.string().min(1).optional().describe("Model id from list_models. Omitted = a strong default for the task."),
  projectId: z.string().optional().describe("Project to file the result under."),
  isPublic: z.boolean().optional().describe("Share on the public Explore feed."),
  idempotencyKey: z.string().max(200).optional().describe("Retries with the same key never charge twice."),
  waitSeconds: waitField,
};

const generateImageSchema = z.object({
  prompt: z.string().min(1).max(8000),
  aspectRatio: z.enum(ASPECT_RATIOS).optional(),
  resolution: z.enum(RESOLUTIONS).optional(),
  numOutputs: z.number().int().min(1).max(8).optional(),
  styleId: z.string().optional().describe("Image style preset id (list_presets kind=style)."),
  referenceAssetIds: z.array(z.string()).max(8).optional().describe("Asset ids of reference images; switches to image editing."),
  characterIds: z.array(z.string()).max(8).optional().describe("Saved character ids to keep identity consistent."),
  negativePrompt: z.string().max(4000).optional(),
  seed: z.number().int().min(0).optional(),
  ...common,
});

const generateVideoSchema = z.object({
  prompt: z.string().min(1).max(8000),
  startFrameAssetId: z.string().optional().describe("Image asset to animate (image-to-video)."),
  endFrameAssetId: z.string().optional().describe("Image asset to end on (needs a start frame)."),
  referenceAssetIds: z.array(z.string()).max(8).optional().describe("Identity/style reference images (reference-to-video)."),
  durationSec: z.number().positive().max(60).optional(),
  aspectRatio: z.enum(ASPECT_RATIOS).optional(),
  resolution: z.enum(RESOLUTIONS).optional(),
  cameraMotionId: z.string().optional().describe("Camera move preset id (list_presets kind=camera)."),
  effectId: z.string().optional().describe("Effect preset id (list_presets kind=effect)."),
  audio: z.boolean().optional().describe("Native audio when the model supports it."),
  characterIds: z.array(z.string()).max(8).optional(),
  ...common,
});

const generateAudioSchema = z.object({
  type: z.enum(["speech", "music", "sound_effect"]),
  text: z.string().min(1).max(20000).describe("Speech: the words to say. Music / SFX: a description of the sound."),
  voiceId: z.string().optional().describe("Voice id for speech."),
  language: z.string().optional(),
  durationSec: z.number().positive().max(600).optional(),
  ...common,
});

const PRESET_KIND_FILTER = ["camera", "effect", "style", "transition", "app"] as const;

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

export const TOOL_NAMES = [
  "list_models",
  "estimate",
  "generate_image",
  "generate_video",
  "generate_audio",
  "get_generation",
  "list_generations",
  "create_production",
  "get_production",
  "steer_production",
  "control_production",
  "list_presets",
] as const;

export function registerStudioTools(server: McpServer): void {
  const readOnly = { readOnlyHint: true, openWorldHint: false } as const;

  server.registerTool(
    "list_models",
    {
      title: "List models",
      description:
        "The image/video/audio model catalog with what each model can do, its credit price and whether it's available to you (billing: platform credits, your own key = 0 credits, or offline mock).",
      inputSchema: z.object({
        kind: z.enum(TASK_KINDS).optional().describe("Only models that support this task kind."),
        modality: z.enum(["image", "video", "audio", "text"]).optional(),
      }),
      annotations: readOnly,
    },
    tool(async (args, p) => {
      const models = await listModelSummaries(p.userId, args);
      return ok({
        models: models.map((m) => ({
          id: m.id,
          name: m.name,
          vendor: m.vendor,
          modality: m.modality,
          kinds: m.kinds,
          tags: m.tags,
          quality: m.quality,
          speed: m.speed,
          pricing: { unit: m.pricing.unit, credits: m.pricing.credits },
          available: m.available,
          billing: m.billing,
          durations: m.capabilities.durations,
          aspectRatios: m.capabilities.aspectRatios,
        })),
      });
    }),
  );

  server.registerTool(
    "estimate",
    {
      title: "Estimate cost",
      description: "Credits a generation would cost before you run it (0 when your own key or the offline mock serves it).",
      inputSchema: z.object({
        kind: z.enum(TASK_KINDS),
        modelId: z.string().min(1),
        params: z.record(z.string(), z.unknown()).default({}).describe("Generation params: durationSec, resolution, numOutputs, audio..."),
      }),
      annotations: readOnly,
    },
    tool(async (args, p) => {
      const { generationParamsSchema } = await import("@/lib/types/generation");
      const params = generationParamsSchema.parse(args.params);
      return ok(await estimateGenerationCost(p.userId, { kind: args.kind, modelId: args.modelId, params }));
    }),
  );

  server.registerTool(
    "generate_image",
    {
      title: "Generate image",
      description:
        "Create images from a prompt. With referenceAssetIds the references are edited/combined instead. Returns the generation with output URLs (or its id to poll).",
      inputSchema: generateImageSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    tool(async (a, p) => {
      const refs = a.referenceAssetIds ?? [];
      const kind: TaskKind = refs.length ? "image-edit" : "text-to-image";
      const model = resolveModel(kind, a.modelId, refs.length ? ["nano-banana-pro", "seedream-5.5", "gpt-image-2"] : ["nano-banana-2", "seedream-5.5", "flux-3"]);
      return startGeneration(
        p.userId,
        {
          kind,
          modelId: model.id,
          params: {
            prompt: a.prompt,
            negativePrompt: a.negativePrompt,
            aspectRatio: a.aspectRatio,
            resolution: a.resolution,
            numOutputs: a.numOutputs,
            styleId: a.styleId,
            seed: a.seed,
            characterIds: a.characterIds,
          },
          inputs: refs.map((assetId) => ({ role: "reference", assetId })),
          projectId: a.projectId,
          isPublic: a.isPublic,
          idempotencyKey: a.idempotencyKey,
        },
        a.waitSeconds,
      );
    }),
  );

  server.registerTool(
    "generate_video",
    {
      title: "Generate video",
      description:
        "Create a video clip: text-to-video, or animate startFrameAssetId (optionally to endFrameAssetId), or from reference images. Supports camera-move and effect presets. Videos take a while: poll get_generation.",
      inputSchema: generateVideoSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    tool(async (a, p) => {
      if (a.endFrameAssetId && !a.startFrameAssetId) throw new HttpError(400, "endFrameAssetId needs startFrameAssetId", "bad_request");
      const inputs: InputRef[] = [];
      let kind: TaskKind = "text-to-video";
      if (a.startFrameAssetId) {
        inputs.push({ role: "start_frame", assetId: a.startFrameAssetId });
        kind = "image-to-video";
        if (a.endFrameAssetId) {
          inputs.push({ role: "end_frame", assetId: a.endFrameAssetId });
          kind = "frames-to-video";
        }
      } else if (a.referenceAssetIds?.length) {
        kind = "reference-to-video";
      }
      for (const assetId of a.referenceAssetIds ?? []) inputs.push({ role: "reference", assetId });
      const model = resolveModel(kind, a.modelId, ["kling-4", "seedance-2.5", "veo-3.1-fast", "wan-3.0", "ltx-2.3"]);
      return startGeneration(
        p.userId,
        {
          kind,
          modelId: model.id,
          params: {
            prompt: a.prompt,
            durationSec: a.durationSec,
            aspectRatio: a.aspectRatio,
            resolution: a.resolution,
            cameraMotionId: a.cameraMotionId,
            effectId: a.effectId,
            audio: a.audio,
            characterIds: a.characterIds,
          },
          inputs,
          projectId: a.projectId,
          isPublic: a.isPublic,
          idempotencyKey: a.idempotencyKey,
        },
        a.waitSeconds,
      );
    }),
  );

  server.registerTool(
    "generate_audio",
    {
      title: "Generate audio",
      description: "Text-to-speech (type=speech, optional voiceId), music (type=music) or a sound effect (type=sound_effect).",
      inputSchema: generateAudioSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    tool(async (a, p) => {
      const kind: TaskKind = a.type === "speech" ? "text-to-speech" : a.type === "music" ? "music" : "sound-effect";
      const preferred = a.type === "speech" ? ["elevenlabs-tts"] : a.type === "music" ? ["elevenlabs-music", "minimax-music-2.6"] : ["elevenlabs-sfx", "mirelo-sfx-2"];
      const model = resolveModel(kind, a.modelId, preferred);
      return startGeneration(
        p.userId,
        {
          kind,
          modelId: model.id,
          params:
            a.type === "speech"
              ? { text: a.text, voiceId: a.voiceId, language: a.language }
              : { prompt: a.text, durationSec: a.durationSec },
          inputs: [],
          projectId: a.projectId,
          isPublic: a.isPublic,
          idempotencyKey: a.idempotencyKey,
        },
        a.waitSeconds,
      );
    }),
  );

  server.registerTool(
    "get_generation",
    {
      title: "Get generation",
      description: "Status, progress and output URLs of a generation.",
      inputSchema: z.object({ id: z.string().min(1), waitSeconds: waitField }),
      annotations: readOnly,
    },
    tool(async (a, p) => {
      const dto = await settle(a.id, p.userId, a.waitSeconds);
      return ok(generationSummary(dto), outputLinks(dto));
    }),
  );

  server.registerTool(
    "list_generations",
    {
      title: "List generations",
      description: "Your recent generations, newest first. Use nextCursor to page.",
      inputSchema: z.object({
        modality: z.enum(["image", "video", "audio"]).optional(),
        kind: z.enum(TASK_KINDS).optional(),
        projectId: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(10),
        cursor: z.string().optional().describe("nextCursor from the previous page."),
      }),
      annotations: readOnly,
    },
    tool(async (a, p) => {
      const cursor = a.cursor ? new Date(a.cursor) : null;
      const page = await listGenerations(p.userId, {
        modality: a.modality,
        kind: a.kind,
        projectId: a.projectId,
        limit: a.limit,
        cursor: cursor && !Number.isNaN(cursor.getTime()) ? cursor : null,
      });
      return ok({ items: page.items.map(generationSummary), nextCursor: page.nextCursor });
    }),
  );

  server.registerTool(
    "create_production",
    {
      title: "Create production",
      description:
        "Start the AI Director: one prompt becomes a finished, edited film (one_shot), a series, or an endless live channel (infinite). It plans, shoots, QA-checks and edits on its own. Track with get_production.",
      inputSchema: z.object({
        prompt: z.string().min(3).max(8000),
        title: z.string().max(200).optional(),
        format: z.enum(PRODUCTION_FORMATS).default("short_film"),
        mode: z.enum(PRODUCTION_MODES).default("one_shot"),
        aspectRatio: z.enum(ASPECT_RATIOS).default("16:9"),
        style: z.string().max(2000).optional(),
        qualityTier: z.enum(QUALITY_TIERS).default("standard"),
        targetEpisodeSeconds: z.number().int().min(10).max(1800).default(60),
        maxEpisodes: z.number().int().min(1).max(1000).optional(),
        budgetCredits: z.number().int().min(0).optional().describe("Stop when this many credits are spent."),
        characterIds: z.array(z.string()).max(12).optional().describe("Saved characters to cast."),
        isPublic: z.boolean().default(false),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    tool(async (a, p) => {
      const { createProductionSchema } = await import("@/lib/director/schema");
      const input = createProductionSchema.parse({
        prompt: a.prompt,
        title: a.title,
        format: a.format,
        mode: a.mode,
        aspectRatio: a.aspectRatio,
        style: a.style,
        qualityTier: a.qualityTier,
        targetEpisodeSeconds: a.targetEpisodeSeconds,
        maxEpisodes: a.maxEpisodes ?? null,
        budgetCredits: a.budgetCredits ?? null,
        isPublic: a.isPublic,
        settings: { characterIds: a.characterIds ?? [] },
      });
      const prod = await createProduction(p.userId, input);
      return ok({
        id: prod.id,
        title: prod.title,
        status: prod.status,
        studioUrl: `${appUrl()}/app/director/${prod.id}`,
        next: `Call get_production with id "${prod.id}" to follow progress; steer_production to give notes.`,
      });
    }),
  );

  server.registerTool(
    "get_production",
    {
      title: "Get production",
      description: "Status of a Director production: stage, episodes with video URLs, live stream, recent director messages.",
      inputSchema: z.object({ id: z.string().min(1) }),
      annotations: readOnly,
    },
    tool(async (a, p) => {
      const state = await getProductionState(a.id, p.userId);
      if (!state || !state.isOwner) throw new HttpError(404, "Production not found", "not_found");
      const links: ContentBlock[] = state.episodes
        .filter((e) => e.render)
        .map((e) => ({ type: "resource_link", uri: e.render!.url, name: `${state.production.id}-ep${e.index}`, mimeType: e.render!.mime, title: e.title ?? `Episode ${e.index}` }));
      return ok(productionSummary(state), links);
    }),
  );

  server.registerTool(
    "steer_production",
    {
      title: "Steer production",
      description: "Give the Director a note (\"make it funnier\", \"introduce a rival\"). Applied to the next episode by default, or re-plans the shots not yet shot.",
      inputSchema: z.object({
        id: z.string().min(1),
        message: z.string().min(1).max(4000),
        scope: z.enum(["next_episode", "current_episode", "remaining_shots"]).default("next_episode"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    tool(async (a, p) => {
      await steerProduction(a.id, p.userId, a.message, a.scope);
      return ok({ ok: true, applied: a.scope });
    }),
  );

  server.registerTool(
    "control_production",
    {
      title: "Pause / resume / stop production",
      description: "pause (running shots finish, nothing new starts), resume, or stop for good (published episodes stay available).",
      inputSchema: z.object({ id: z.string().min(1), action: z.enum(["pause", "resume", "stop"]) }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    tool(async (a, p) => {
      if (a.action === "pause") await pauseProduction(a.id, p.userId);
      else if (a.action === "resume") await resumeProduction(a.id, p.userId);
      else await stopProduction(a.id, p.userId);
      const state = await getProductionState(a.id, p.userId);
      return ok({ ok: true, status: state?.production.status ?? null });
    }),
  );

  server.registerTool(
    "list_presets",
    {
      title: "List presets",
      description: "Camera moves, effects, image styles, transitions and one-click apps (templates) with their ids.",
      inputSchema: z.object({
        kind: z.enum(PRESET_KIND_FILTER).optional(),
        query: z.string().max(100).optional().describe("Case-insensitive search in name / category / description."),
        limit: z.number().int().min(1).max(300).default(100),
      }),
      annotations: readOnly,
    },
    tool(async (a) => {
      const q = a.query?.trim().toLowerCase();
      const match = (...fields: string[]) => !q || fields.some((f) => f.toLowerCase().includes(q));
      const presets =
        a.kind === "app"
          ? []
          : ALL_PRESETS.filter((x) => (!a.kind || x.kind === a.kind) && match(x.name, x.category, x.description)).map((x) => ({
              id: x.id,
              kind: x.kind,
              name: x.name,
              category: x.category,
              description: x.description,
            }));
      const apps =
        a.kind && a.kind !== "app"
          ? []
          : APPS.filter((x) => match(x.name, x.category, x.description)).map((x) => ({
              slug: x.slug,
              name: x.name,
              category: x.category,
              kind: x.kind,
              modelId: x.modelId,
              inputs: x.inputs.map((i) => ({ role: i.role, label: i.label, required: i.required })),
              description: x.description,
            }));
      const total = presets.length + apps.length;
      return ok({ presets: presets.slice(0, a.limit), apps: apps.slice(0, Math.max(0, a.limit - Math.min(presets.length, a.limit))), total });
    }),
  );
}
