import "server-only";
/**
 * CONTRACT (owner: WP1 core-generation). The single entry point for running any model.
 * createGeneration validates the model/kind/inputs, estimates credits, debits the right
 * wallet (skipped for BYOK / mock), inserts the generations row and enqueues
 * `generation.run`. Progress + completion are published as `generation.updated` events.
 */
import { and, desc, eq, gte, inArray, isNull, isNotNull, lt } from "drizzle-orm";
import { db } from "@/server/db";
import { generations, type GenerationRow } from "@/server/db/schema";
import { debit, refundRef } from "@/server/credits";
import { publish } from "@/server/events/bus";
import { HttpError, badRequest, notFound } from "@/server/http";
import { cancelJobsByRef, enqueue } from "@/server/jobs/queue";
import { getProvider, resolveCredentials, selectRoute } from "@/server/providers/registry";
import { paginateByCreatedAt } from "@/server/assets/pagination";
import { newId } from "@/lib/ids";
import { estimateCredits, getModel } from "@/lib/models";
import { expandPrompt, getPreset } from "@/lib/presets";
import {
  PROVIDER_IDS,
  TASK_KINDS,
  TASK_MODALITY,
  createGenerationSchema,
  type BillingMode,
  type CreateGenerationInput,
  type GenerationDTO,
  type GenerationParams,
  type ProviderId,
  type TaskKind,
} from "@/lib/types/generation";
import { cleanupInputCache } from "./context";
import { toGenerationDTO, toGenerationDTOs } from "./dto";
import { GENERATION_JOB } from "./run";
import { assertParentVisible, assertProjectOwner, normalizeParams, validateInputs, validatePrompt } from "./validate";

export { toGenerationDTO, toGenerationDTOs } from "./dto";
export { isPublicAppUrl, verifyWebhookSignature, webhookUrlFor } from "./context";

export interface CreateGenerationOptions {
  productionId?: string;
  shotId?: string;
  /** Job priority (Director shots use higher priority for the shot currently on air). */
  priority?: number;
  /** Charge credits to the user (default) or skip (production pre-paid, internal utility). */
  skipCredits?: boolean;
  /** Prefer / avoid providers (Director failover). */
  preferProvider?: string;
  excludeProviders?: string[];
}

const ENHANCE_TIMEOUT_MS = 25_000;

function asProviderIds(ids: string[] | undefined): ProviderId[] | undefined {
  return ids?.filter((id): id is ProviderId => (PROVIDER_IDS as readonly string[]).includes(id));
}

/** Optional Claude prompt rewrite; any failure (no key, stub, timeout) keeps the original. */
async function maybeEnhancePrompt(prompt: string, ctx: { kind: TaskKind; modelName: string; cameraMotion?: string; style?: string }): Promise<string> {
  if (!prompt.trim()) return prompt;
  try {
    const llm = await import("@/server/llm");
    let available = false;
    try {
      available = llm.llmAvailable();
    } catch {
      available = false;
    }
    if (!available) return prompt;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("prompt enhancement timed out")), ENHANCE_TIMEOUT_MS);
    });
    try {
      const enhanced = await Promise.race([llm.enhancePrompt(prompt, ctx), timeout]);
      return typeof enhanced === "string" && enhanced.trim() ? enhanced.trim().slice(0, 8000) : prompt;
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    console.warn("[generation] prompt enhancement skipped:", err instanceof Error ? err.message : err);
    return prompt;
  }
}

async function findByIdempotencyKey(userId: string, key: string): Promise<GenerationRow | null> {
  const [row] = await db
    .select()
    .from(generations)
    .where(and(eq(generations.userId, userId), eq(generations.idempotencyKey, key)))
    .limit(1);
  return row ?? null;
}

export async function createGeneration(userId: string, rawInput: CreateGenerationInput, opts: CreateGenerationOptions = {}): Promise<GenerationRow> {
  // Internal callers pass objects too: validate the same way as the public API.
  const input = createGenerationSchema.parse(rawInput);
  const model = getModel(input.modelId);
  if (!model) throw new HttpError(404, `Unknown model "${input.modelId}"`, "unknown_model");
  if (!model.kinds.includes(input.kind)) {
    throw badRequest(`${model.name} does not support ${input.kind} (supported: ${model.kinds.join(", ")})`);
  }

  if (input.idempotencyKey) {
    const existing = await findByIdempotencyKey(userId, input.idempotencyKey);
    if (existing) return existing;
  }

  const params = normalizeParams(model, input.params);
  await validateInputs(userId, model, input.kind, input.inputs, params);
  if (input.projectId) await assertProjectOwner(userId, input.projectId);
  if (input.parentId) await assertParentVisible(userId, input.parentId);

  const rawPrompt = params.prompt ?? "";
  let prompt = expandPrompt(rawPrompt, { cameraMotionId: params.cameraMotionId, effectId: params.effectId, styleId: params.styleId });
  validatePrompt(input.kind, prompt, params);
  if (params.enhancePrompt) {
    prompt = await maybeEnhancePrompt(prompt, {
      kind: input.kind,
      modelName: model.name,
      cameraMotion: getPreset(params.cameraMotionId)?.name,
      style: getPreset(params.styleId)?.name,
    });
  }

  const route = await selectRoute(userId, model, input.kind, {
    preferProvider: asProviderIds(opts.preferProvider ? [opts.preferProvider] : undefined)?.[0],
    excludeProviders: asProviderIds(opts.excludeProviders),
  });
  if (!route) {
    throw new HttpError(503, `No provider is configured for ${model.name}. Add an API key in Settings.`, "no_provider");
  }

  const platformCost = estimateCredits(model, input.kind, params);
  const charge = route.billing === "platform" && !opts.skipCredits;
  const cost = charge ? platformCost : 0;
  const billing: BillingMode = route.billing === "platform" && opts.skipCredits ? "free" : route.billing;
  const id = newId("gen");

  // Debit first (throws InsufficientCreditsError -> 402); every later failure refunds.
  if (cost > 0) {
    await debit(userId, cost, { reason: "generation", refType: "generation", refId: id, note: `${model.name} · ${input.kind}` });
  }
  let row: GenerationRow | undefined;
  try {
    const inserted = await db
      .insert(generations)
      .values({
        id,
        userId,
        projectId: input.projectId ?? null,
        kind: input.kind,
        modelId: model.id,
        provider: route.adapter.info.id,
        endpoint: route.route.endpoint,
        status: "queued",
        progress: 0,
        prompt,
        params,
        inputs: input.inputs,
        costCredits: cost,
        billing,
        parentId: input.parentId ?? null,
        appSlug: input.appSlug ?? null,
        productionId: opts.productionId ?? null,
        shotId: opts.shotId ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        isPublic: input.isPublic ?? false,
      })
      .onConflictDoNothing()
      .returning();
    row = inserted[0];
    if (!row) {
      // Lost an idempotency race to a concurrent identical request.
      if (cost > 0) await refundRef(userId, "generation", id, "Duplicate request");
      const existing = input.idempotencyKey ? await findByIdempotencyKey(userId, input.idempotencyKey) : null;
      if (existing) return existing;
      throw new Error("Could not create the generation");
    }
    await enqueue(
      GENERATION_JOB,
      { generationId: id },
      { userId, refType: "generation", refId: id, dedupeKey: `generation:${id}`, priority: opts.priority ?? 0, maxAttempts: 3 },
    );
  } catch (err) {
    if (cost > 0) await refundRef(userId, "generation", id, "Refund: could not queue").catch((e) => console.error("[generation] refund failed", e));
    if (row) {
      await db
        .update(generations)
        .set({ status: "failed", error: "Could not be queued", completedAt: new Date() })
        .where(eq(generations.id, id))
        .catch(() => undefined);
    }
    throw err;
  }
  publish({ type: "generation.updated", userId, id, data: { status: "queued", progress: 0 } });
  return row;
}

/** Credits a request would cost (0 when the user's own key or the mock provider would serve it). */
export async function estimateGenerationCost(
  userId: string,
  input: { kind: TaskKind; modelId: string; params: GenerationParams },
): Promise<{ credits: number; billing: "platform" | "byok" | "mock"; provider: string | null }> {
  const model = getModel(input.modelId);
  if (!model) throw new HttpError(404, `Unknown model "${input.modelId}"`, "unknown_model");
  if (!TASK_KINDS.includes(input.kind) || !model.kinds.includes(input.kind)) {
    throw badRequest(`${model.name} does not support ${input.kind}`);
  }
  const params = normalizeParams(model, input.params ?? {});
  const credits = estimateCredits(model, input.kind, params);
  const route = await selectRoute(userId, model, input.kind);
  if (!route) return { credits, billing: "platform", provider: null };
  const billing = route.billing === "byok" ? "byok" : route.billing === "mock" ? "mock" : "platform";
  return { credits: billing === "platform" ? credits : 0, billing, provider: route.adapter.info.id };
}

export async function getGeneration(id: string): Promise<GenerationRow | null> {
  const [row] = await db.select().from(generations).where(eq(generations.id, id)).limit(1);
  return row ?? null;
}

/** DTO for the owner, or for anyone when the generation is public; null otherwise. */
export async function getGenerationDTO(id: string, viewerId?: string): Promise<GenerationDTO | null> {
  const row = await getGeneration(id);
  if (!row) return null;
  if (row.userId !== viewerId && !row.isPublic) return null;
  return toGenerationDTO(row);
}

function kindsForModality(modality: "image" | "video" | "audio" | "text"): TaskKind[] {
  return TASK_KINDS.filter((k) => TASK_MODALITY[k] === modality);
}

export async function listGenerations(
  userId: string,
  q: {
    kind?: TaskKind;
    modality?: "image" | "video" | "audio";
    projectId?: string;
    limit?: number;
    cursor?: Date | null;
    /** Only generations made by this production / only the user's own studio work. */
    productionId?: string;
    excludeProductions?: boolean;
    status?: GenerationRow["status"];
  },
): Promise<{ items: GenerationDTO[]; nextCursor: string | null }> {
  const page = await paginateByCreatedAt(q.limit ?? 30, q.cursor ?? null, (range) => {
    const where = and(
      eq(generations.userId, userId),
      q.kind ? eq(generations.kind, q.kind) : undefined,
      // "audio" also covers speech-to-text (text outputs) so transcripts show in audio views.
      q.modality ? inArray(generations.kind, q.modality === "audio" ? [...kindsForModality("audio"), ...kindsForModality("text")] : kindsForModality(q.modality)) : undefined,
      q.projectId ? eq(generations.projectId, q.projectId) : undefined,
      q.productionId ? eq(generations.productionId, q.productionId) : undefined,
      q.excludeProductions ? isNull(generations.productionId) : undefined,
      q.status ? eq(generations.status, q.status) : undefined,
      range.before ? lt(generations.createdAt, range.before) : undefined,
      range.from ? gte(generations.createdAt, range.from) : undefined,
    );
    const query = db.select().from(generations).where(where).orderBy(desc(generations.createdAt), desc(generations.id));
    return range.limit === null ? query : query.limit(range.limit);
  });
  return { items: await toGenerationDTOs(page.items), nextCursor: page.nextCursor };
}

export async function listPublicGenerations(q: {
  modality?: "image" | "video";
  modelId?: string;
  limit?: number;
  cursor?: Date | null;
  viewerId?: string;
}): Promise<{ items: GenerationDTO[]; nextCursor: string | null }> {
  const page = await paginateByCreatedAt(q.limit ?? 30, q.cursor ?? null, (range) => {
    const where = and(
      eq(generations.isPublic, true),
      eq(generations.status, "succeeded"),
      q.modality ? inArray(generations.kind, kindsForModality(q.modality)) : undefined,
      q.modelId ? eq(generations.modelId, q.modelId) : undefined,
      isNotNull(generations.completedAt),
      range.before ? lt(generations.createdAt, range.before) : undefined,
      range.from ? gte(generations.createdAt, range.from) : undefined,
    );
    const query = db.select().from(generations).where(where).orderBy(desc(generations.createdAt), desc(generations.id));
    return range.limit === null ? query : query.limit(range.limit);
  });
  // Outputs deleted by their owner disappear from the feed.
  const items = (await toGenerationDTOs(page.items)).filter((g) => g.outputs.length > 0);
  return { items, nextCursor: page.nextCursor };
}

/** Cancel a queued/running generation: stop its job, cancel at the provider, refund. */
export async function cancelGeneration(id: string, userId: string): Promise<void> {
  const gen = await getGeneration(id);
  if (!gen || gen.userId !== userId) throw notFound("Generation");
  if (gen.status === "canceled") return;
  if (gen.status === "succeeded" || gen.status === "failed") {
    throw new HttpError(409, `Generation already ${gen.status}`, "already_finished");
  }
  const updated = await db
    .update(generations)
    .set({ status: "canceled", statusMessage: "Canceled", completedAt: new Date() })
    .where(and(eq(generations.id, id), inArray(generations.status, ["queued", "running"])))
    .returning({ id: generations.id });
  if (!updated.length) {
    // Finished concurrently; report what actually happened.
    const now = await getGeneration(id);
    if (now?.status === "canceled") return;
    throw new HttpError(409, `Generation already ${now?.status ?? "finished"}`, "already_finished");
  }
  await cancelJobsByRef("generation", id);

  if (gen.externalId && gen.provider) {
    const adapter = getProvider(gen.provider);
    const model = getModel(gen.modelId);
    if (adapter?.cancel && model) {
      try {
        const creds = gen.provider === "mock" ? { credentials: {} } : await resolveCredentials(userId, gen.provider);
        const route = model.routes.find((r) => r.provider === gen.provider && r.endpoint === gen.endpoint) ?? { provider: gen.provider, endpoint: gen.endpoint ?? model.id };
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        try {
          await adapter.cancel(
            { kind: gen.kind, model, route, params: gen.params, prompt: gen.prompt ?? "", inputs: [] },
            gen.externalId,
            {
              userId,
              generationId: id,
              credentials: creds?.credentials ?? {},
              signal: controller.signal,
              appUrlIsPublic: false,
              webhookUrl: "",
              readInput: async () => Buffer.alloc(0),
              dataUri: async () => "",
              log: (m) => console.log(`[generation ${id}] ${m}`),
            },
          );
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        console.warn(`[generation] provider cancel failed for ${id}:`, err instanceof Error ? err.message : err);
      }
    }
  }
  await refundRef(userId, "generation", id, "Refund: generation canceled");
  await cleanupInputCache(id);
  publish({ type: "generation.updated", userId, id, data: { status: "canceled" } });
}

/** Status snapshot for many generations (Director polling). */
export async function getGenerationsStatus(ids: string[]): Promise<Array<Pick<GenerationRow, "id" | "status" | "progress" | "error" | "outputAssetIds">>> {
  if (!ids.length) return [];
  return db
    .select({
      id: generations.id,
      status: generations.status,
      progress: generations.progress,
      error: generations.error,
      outputAssetIds: generations.outputAssetIds,
    })
    .from(generations)
    .where(inArray(generations.id, [...new Set(ids)]));
}
