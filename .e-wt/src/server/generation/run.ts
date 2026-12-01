import "server-only";
/**
 * `generation.run` — re-entrant state machine per generation:
 *
 *   submit ──pending──▶ poll (wait/re-run, no worker slot held) ──completed──▶ ingest ──▶ done
 *     │  └─completed────────────────────────────────────────────────────────┘
 *     └─ non-retryable failure ──▶ fail over once to the next configured real route
 *
 * Retryable provider errors go back to `submit` through the job's attempts/backoff;
 * transient poll errors are retried in place. Permanent failure (onFinalFailure) marks the
 * generation failed and refunds its credits. Every state change publishes
 * `generation.updated`.
 */
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { assets, generations, type AssetRow, type GenerationRow } from "@/server/db/schema";
import { createAssetFromBuffer, createAssetFromFile, createAssetFromUrl, type NewAssetMeta } from "@/server/assets";
import { refundRef } from "@/server/credits";
import { publish } from "@/server/events/bus";
import type { JobContext, JobOutcome } from "@/server/jobs/types";
import { getProvider, mockRoute, resolveCredentials, selectRoute } from "@/server/providers/registry";
import { ProviderError, type ProviderAdapter, type ProviderOutput, type ProviderRequest } from "@/server/providers/types";
import { extFromMime, keys, mimeFromExt, storage } from "@/server/storage";
import { getModel } from "@/lib/models";
import type { ModelDef, ModelRoute } from "@/lib/models/types";
import { TASK_MODALITY, type AssetKind, type BillingMode, type ProviderId } from "@/lib/types/generation";
import { buildProviderContext, cleanupInputCache, resolveInputs } from "./context";

export const GENERATION_JOB = "generation.run";

const DEFAULT_POLL_MS = 4_000;
const MAX_POLL_MS = 15_000;
const MAX_POLL_ERRORS = 6;
/** Give up on a provider job that has not finished after this long. */
const MAX_PROVIDER_WAIT_MS = 75 * 60_000;

export interface GenerationJobPayload {
  generationId: string;
  [key: string]: unknown;
}

interface RunState {
  phase: "submit" | "poll";
  provider?: ProviderId;
  endpoint?: string;
  externalId?: string;
  providerState?: Record<string, unknown>;
  polls?: number;
  pollErrors?: number;
  submittedAt?: number;
  failedOver?: boolean;
  /** Asset ids created so far, by output index ("" for json outputs). */
  ingested?: string[];
  [key: string]: unknown;
}

const TERMINAL = new Set(["succeeded", "failed", "canceled"]);

async function loadGeneration(id: string): Promise<GenerationRow | null> {
  const [row] = await db.select().from(generations).where(eq(generations.id, id)).limit(1);
  return row ?? null;
}

function emit(gen: Pick<GenerationRow, "id" | "userId">, data: Record<string, unknown>): void {
  publish({ type: "generation.updated", userId: gen.userId, id: gen.id, data });
}

/** Update a still-active generation; returns false when it was canceled/finished meanwhile. */
async function updateActive(id: string, patch: Partial<typeof generations.$inferInsert>): Promise<boolean> {
  const rows = await db
    .update(generations)
    .set(patch)
    .where(and(eq(generations.id, id), inArray(generations.status, ["queued", "running"])))
    .returning({ id: generations.id });
  return rows.length > 0;
}

function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.length > 2000 ? `${msg.slice(0, 1997)}…` : msg;
}

/** Retryable unless the adapter says otherwise (network errors, 5xx, rate limits). */
function isRetryable(err: unknown): boolean {
  if (err instanceof ProviderError) return err.retryable;
  return true;
}

/** Time-based progress when the provider reports none: eases towards 90 %. */
function estimatedProgress(model: ModelDef, kind: GenerationRow["kind"], elapsedMs: number): number {
  const modality = TASK_MODALITY[kind];
  const base = modality === "video" ? 90_000 : modality === "image" ? 15_000 : 20_000;
  const expected = (base * (6 - Math.min(5, Math.max(1, model.speed)))) / 3;
  return 0.08 + 0.82 * (1 - Math.exp(-elapsedMs / expected));
}

interface ResolvedRun {
  adapter: ProviderAdapter;
  route: ModelRoute;
  credentials: Record<string, string>;
}

/** The route chosen at creation (or by failover); credentials are re-resolved each run. */
async function resolveRun(gen: GenerationRow, model: ModelDef, state: RunState): Promise<ResolvedRun | null> {
  const providerId = (state.provider ?? gen.provider ?? "mock") as ProviderId;
  const endpoint = state.endpoint ?? gen.endpoint ?? model.id;
  const adapter = getProvider(providerId);
  if (!adapter) return null;
  if (providerId === "mock") return { adapter, route: mockRoute(model), credentials: {} };
  const route =
    model.routes.find((r) => r.provider === providerId && r.endpoint === endpoint) ??
    model.routes.find((r) => r.provider === providerId && (!r.kinds || r.kinds.includes(gen.kind)));
  if (!route) return null;
  const creds = await resolveCredentials(gen.userId, providerId);
  if (!creds) return null;
  // Charged as "your own key" at creation: never silently switch to the platform key.
  if (gen.billing === "byok" && creds.billing !== "byok") return null;
  return { adapter, route, credentials: creds.credentials };
}

function buildRequest(gen: GenerationRow, model: ModelDef, route: ModelRoute, inputs: ProviderRequest["inputs"]): ProviderRequest {
  const p = gen.params;
  return {
    kind: gen.kind,
    model,
    route,
    params: p,
    prompt: gen.prompt ?? p.prompt ?? "",
    negativePrompt: p.negativePrompt,
    aspectRatio: p.aspectRatio ?? model.defaults?.aspectRatio,
    resolution: p.resolution ?? model.defaults?.resolution,
    durationSec: p.durationSec ?? model.defaults?.durationSec,
    inputs,
  };
}

// ---------------------------------------------------------------------------
// Ingest
// ---------------------------------------------------------------------------

function outputAssetKind(o: ProviderOutput): AssetKind {
  if (o.kind === "text") return o.mime === "text/vtt" || o.mime === "application/x-subrip" ? "subtitle" : "document";
  if (o.kind === "json") return "document";
  return o.kind;
}

function guessMime(o: ProviderOutput, kind: AssetKind): string {
  if (o.mime) return o.mime;
  let fromPath = o.localPath ?? null;
  if (!fromPath && o.url && !o.url.startsWith("data:")) {
    try {
      fromPath = new URL(o.url).pathname;
    } catch {
      fromPath = null;
    }
  }
  const ext = fromPath ? path.extname(fromPath) : "";
  const guessed = ext ? mimeFromExt(ext) : "application/octet-stream";
  if (guessed !== "application/octet-stream") return guessed;
  if (o.url) return "application/octet-stream"; // let the download's content-type decide
  return kind === "image" ? "image/png" : kind === "video" ? "video/mp4" : kind === "audio" ? "audio/mpeg" : kind === "document" ? "text/plain" : "application/octet-stream";
}

function extFor(mime: string, kind: AssetKind): string {
  const ext = extFromMime(mime);
  if (ext !== "bin") return ext;
  if (mime === "text/plain") return "txt";
  return kind === "image" ? "png" : kind === "video" ? "mp4" : kind === "audio" ? "mp3" : "bin";
}

function titleFor(gen: GenerationRow, model: ModelDef): string {
  const text = (gen.params.prompt || gen.prompt || "").replace(/\s+/g, " ").trim();
  if (!text) return model.name;
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

async function ingestOutput(gen: GenerationRow, model: ModelDef, provider: ProviderId, o: ProviderOutput, index: number): Promise<AssetRow> {
  const kind = outputAssetKind(o);
  const mime = guessMime(o, kind);
  const storageKey = keys.generationOutput(gen.userId, gen.id, index, extFor(mime, kind));
  // A previous run may have stored this output before crashing; reuse it.
  const [existing] = await db.select().from(assets).where(eq(assets.storageKey, storageKey)).limit(1);
  if (existing && !existing.deletedAt) return existing;
  if (existing) await db.delete(assets).where(eq(assets.id, existing.id));
  const meta: NewAssetMeta = {
    userId: gen.userId,
    kind,
    mime,
    source: "generation",
    title: titleFor(gen, model),
    projectId: gen.projectId,
    generationId: gen.id,
    productionId: gen.productionId,
    isPublic: gen.isPublic,
    metadata: {
      modelId: gen.modelId,
      taskKind: gen.kind,
      provider,
      outputIndex: index,
      ...(o.text ? { text: o.text } : {}),
    },
    width: o.width ?? null,
    height: o.height ?? null,
    durationMs: o.durationSec ? Math.round(o.durationSec * 1000) : null,
    storageKey,
    processNow: kind === "image",
  };
  if (o.localPath) return createAssetFromFile(o.localPath, meta);
  if (o.data) return createAssetFromBuffer(o.data, meta);
  if (o.url) return createAssetFromUrl(o.url, meta);
  if (o.text !== undefined) return createAssetFromBuffer(Buffer.from(o.text, "utf8"), { ...meta, mime: o.mime ?? "text/plain" });
  if (o.json !== undefined) return createAssetFromBuffer(Buffer.from(JSON.stringify(o.json, null, 2), "utf8"), { ...meta, mime: "application/json" });
  throw new ProviderError("Provider returned an output without content", false);
}

/** Merge structured provider data (word timings, transcripts) into the media assets' metadata. */
async function attachJson(assetIds: string[], payloads: unknown[]): Promise<void> {
  if (!assetIds.length || !payloads.length) return;
  const merged: Record<string, unknown> = {};
  for (const p of payloads) {
    if (p && typeof p === "object" && !Array.isArray(p)) Object.assign(merged, p as Record<string, unknown>);
    else merged.data = p;
  }
  // Well-known keys at the top level; everything under `result`.
  const extra: Record<string, unknown> = { result: merged };
  if (Array.isArray(merged.words)) extra.words = merged.words;
  if (typeof merged.text === "string") extra.transcript = merged.text;
  await db
    .update(assets)
    .set({ metadata: sql`${assets.metadata} || ${JSON.stringify(extra)}::jsonb` })
    .where(inArray(assets.id, assetIds));
}

async function ingest(ctx: JobContext<GenerationJobPayload>, gen: GenerationRow, model: ModelDef, state: RunState, outputs: ProviderOutput[], provider: ProviderId): Promise<JobOutcome> {
  if (!outputs.length) return fail(ctx, gen, model, state, new ProviderError("The provider finished without returning any output", false));
  if (!(await updateActive(gen.id, { progress: 0.92, statusMessage: "Saving results" }))) return { status: "done", result: { skipped: "inactive" } };
  emit(gen, { status: "running", progress: 0.92, message: "Saving results" });

  // json outputs are attached to the media assets' metadata (or stored as documents when
  // the provider returned nothing else).
  const hasMedia = outputs.some((o) => o.kind !== "json");
  const ingested = [...(state.ingested ?? [])];
  try {
    for (let i = ingested.length; i < outputs.length; i++) {
      const o = outputs[i]!;
      if (o.kind === "json" && hasMedia) {
        ingested.push("");
      } else {
        const asset = await ingestOutput(gen, model, provider, o, i);
        ingested.push(asset.id);
      }
      await ctx.saveState({ ...state, ingested });
    }
  } catch (err) {
    if (state.phase === "poll" && isRetryable(err) && !ctx.signal.aborted) {
      // The provider result is still there: retry by polling again (never resubmit and pay twice).
      await ctx.saveState({ ...state, ingested });
      ctx.log(`ingest failed, will re-poll: ${errorMessage(err)}`);
      return { status: "fail", error: `Saving results failed: ${errorMessage(err)}`, retryable: true };
    }
    return fail(ctx, gen, model, state, err);
  }
  const assetIds = ingested.filter(Boolean);
  if (hasMedia) await attachJson(assetIds, outputs.filter((o) => o.kind === "json").map((o) => o.json));

  const finished = await updateActive(gen.id, {
    status: "succeeded",
    progress: 1,
    outputAssetIds: assetIds,
    statusMessage: null,
    error: null,
    completedAt: new Date(),
  });
  if (!finished) {
    // Canceled while we were downloading: don't leave orphaned outputs behind.
    await discardPartialOutputs(gen.id);
    await cleanupInputCache(gen.id);
    return { status: "done", result: { skipped: "canceled" } };
  }
  emit(gen, { status: "succeeded", progress: 1, outputAssetIds: assetIds });
  await cleanupInputCache(gen.id);
  return { status: "done", result: { outputAssetIds: assetIds } };
}

// ---------------------------------------------------------------------------
// Failure handling
// ---------------------------------------------------------------------------

/**
 * Remove outputs saved by an attempt that is being abandoned (resubmit / failover /
 * cancel / failure). They never became visible results, so rows are hard-deleted: their
 * deterministic storage keys must be reusable by the next attempt.
 */
async function discardPartialOutputs(generationId: string): Promise<void> {
  const partial = await db.select().from(assets).where(eq(assets.generationId, generationId));
  if (!partial.length) return;
  const s = storage();
  await Promise.all(
    partial
      .flatMap((a) => [a.storageKey, a.thumbnailKey, a.posterKey])
      .filter((k): k is string => !!k)
      .map((k) => s.delete(k).catch(() => undefined)),
  );
  await db.delete(assets).where(eq(assets.generationId, generationId));
}

/**
 * Non-retryable failure of a real provider: fail over once to the next configured route
 * (never to the offline mock, never from free to paid billing). Returns null when no
 * failover is possible.
 */
async function failover(ctx: JobContext<GenerationJobPayload>, gen: GenerationRow, model: ModelDef, state: RunState, reason: string): Promise<JobOutcome | null> {
  const current = (state.provider ?? gen.provider ?? "mock") as ProviderId;
  if (state.failedOver || current === "mock") return null;
  const next = await selectRoute(gen.userId, model, gen.kind, { excludeProviders: [current, "mock"] });
  if (!next || next.adapter.info.id === "mock" || next.adapter.info.id === current) return null;
  const oldBilling = gen.billing;
  let newBilling: BillingMode = next.billing;
  if (oldBilling === "free") newBilling = "free"; // pre-paid / internal generations stay free
  else if (oldBilling !== "platform" && newBilling === "platform") return null; // would start charging
  const patch: Partial<typeof generations.$inferInsert> = {
    provider: next.adapter.info.id,
    endpoint: next.route.endpoint,
    billing: newBilling,
    externalId: null,
    statusMessage: `Retrying on ${next.adapter.info.label}`,
  };
  if (oldBilling === "platform" && newBilling === "byok") {
    // The user's own key pays now: give the platform charge back.
    await refundRef(gen.userId, "generation", gen.id, "Served with your own key after failover");
    patch.costCredits = 0;
  }
  if (!(await updateActive(gen.id, patch))) return { status: "done", result: { skipped: "inactive" } };
  await discardPartialOutputs(gen.id);
  ctx.log(`failing over from ${current} to ${next.adapter.info.id}: ${reason}`);
  emit(gen, { status: "running", progress: gen.progress, message: patch.statusMessage });
  const nextState: RunState = { phase: "submit", provider: next.adapter.info.id, endpoint: next.route.endpoint, failedOver: true };
  await ctx.saveState(nextState);
  return { status: "wait", delayMs: 250, state: nextState };
}

async function fail(ctx: JobContext<GenerationJobPayload>, gen: GenerationRow, model: ModelDef, state: RunState, err: unknown): Promise<JobOutcome> {
  const message = errorMessage(err);
  if (ctx.signal.aborted) {
    // Canceled / timed out / worker shutdown: the worker decides what happens next.
    return { status: "fail", error: message || "Interrupted", retryable: true };
  }
  if (isRetryable(err)) {
    // Resubmitting produces new outputs: drop anything an earlier ingest saved.
    await discardPartialOutputs(gen.id);
    const resubmit: RunState = { ...state, phase: "submit", externalId: undefined, providerState: undefined, polls: 0, pollErrors: 0, ingested: undefined };
    await ctx.saveState(resubmit);
    const attempt = ctx.job.attempts + 1;
    if (attempt < ctx.job.maxAttempts) {
      await updateActive(gen.id, { statusMessage: `Retrying (attempt ${attempt + 1} of ${ctx.job.maxAttempts}): ${message.slice(0, 200)}` });
      emit(gen, { status: "running", progress: gen.progress, message: "Retrying" });
    }
    return { status: "fail", error: message, retryable: true };
  }
  const over = await failover(ctx, gen, model, state, message);
  if (over) return over;
  return { status: "fail", error: message, retryable: false };
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export async function runGenerationJob(ctx: JobContext<GenerationJobPayload>): Promise<JobOutcome> {
  const generationId = String(ctx.payload.generationId ?? "");
  const gen = await loadGeneration(generationId);
  if (!gen) return { status: "done", result: { skipped: "missing" } };
  if (TERMINAL.has(gen.status)) return { status: "done", result: { skipped: gen.status } };
  const model = getModel(gen.modelId);
  // Permanent: onFinalFailure marks the generation failed and refunds it.
  if (!model) return { status: "fail", error: `Unknown model ${gen.modelId}`, retryable: false };

  const state: RunState = { phase: "submit", ...(ctx.state as Partial<RunState>) };
  const run = await resolveRun(gen, model, state);
  if (!run) {
    return fail(ctx, gen, model, state, new ProviderError(`Provider ${state.provider ?? gen.provider ?? "?"} is not configured any more`, false));
  }
  const providerId = run.adapter.info.id;

  let inputs: ProviderRequest["inputs"];
  try {
    inputs = await resolveInputs(gen);
  } catch (err) {
    // A deleted input fails on every provider: no failover. Storage hiccups retry.
    if (err instanceof ProviderError && !err.retryable) return { status: "fail", error: err.message, retryable: false };
    return fail(ctx, gen, model, state, err);
  }
  const req = buildRequest(gen, model, run.route, inputs);
  const pctx = buildProviderContext({ gen, provider: providerId, jobId: ctx.job.id, credentials: run.credentials, signal: ctx.signal, log: ctx.log });

  if (state.phase === "submit") {
    const started = await updateActive(gen.id, {
      status: "running",
      startedAt: gen.startedAt ?? new Date(),
      progress: Math.max(gen.progress, 0.03),
      statusMessage: "Submitting",
    });
    if (!started) return { status: "done", result: { skipped: "inactive" } };
    emit(gen, { status: "running", progress: Math.max(gen.progress, 0.03), message: "Submitting" });

    let submitted;
    try {
      submitted = await run.adapter.submit(req, pctx);
    } catch (err) {
      return fail(ctx, gen, model, { ...state, provider: providerId, endpoint: run.route.endpoint }, err);
    }
    if (submitted.type === "completed") {
      return ingest(ctx, gen, model, { ...state, provider: providerId, endpoint: run.route.endpoint }, submitted.outputs, providerId);
    }
    const next: RunState = {
      ...state,
      phase: "poll",
      provider: providerId,
      endpoint: run.route.endpoint,
      externalId: submitted.externalId,
      providerState: submitted.state ?? {},
      polls: 0,
      pollErrors: 0,
      submittedAt: Date.now(),
      ingested: undefined,
    };
    await ctx.saveState(next);
    await updateActive(gen.id, { externalId: submitted.externalId, progress: 0.08, statusMessage: "Queued at provider" });
    emit(gen, { status: "running", progress: 0.08, message: "Queued at provider" });
    return { status: "wait", delayMs: Math.min(MAX_POLL_MS, Math.max(250, submitted.pollAfterMs ?? DEFAULT_POLL_MS)), state: next, progress: 0.08 };
  }

  // phase === "poll"
  const externalId = state.externalId ?? gen.externalId;
  if (!externalId) return fail(ctx, gen, model, state, new ProviderError("Lost the provider job id; resubmitting", true));
  const elapsed = Date.now() - (state.submittedAt ?? gen.startedAt?.getTime() ?? Date.now());
  if (elapsed > MAX_PROVIDER_WAIT_MS) {
    await run.adapter.cancel?.(req, externalId, pctx).catch(() => undefined);
    return fail(ctx, gen, model, state, new ProviderError(`Timed out after ${Math.round(elapsed / 60_000)} minutes waiting for ${run.adapter.info.label}`, false));
  }

  let polled;
  try {
    polled = await run.adapter.poll(req, externalId, state.providerState ?? {}, pctx);
  } catch (err) {
    if (ctx.signal.aborted || !isRetryable(err)) return fail(ctx, gen, model, state, err);
    // Transient poll error: the provider job is probably still running; poll again later.
    const pollErrors = (state.pollErrors ?? 0) + 1;
    if (pollErrors >= MAX_POLL_ERRORS) return fail(ctx, gen, model, state, err);
    const next: RunState = { ...state, pollErrors };
    ctx.log(`poll error ${pollErrors}/${MAX_POLL_ERRORS}: ${errorMessage(err)}`);
    return { status: "wait", delayMs: Math.min(60_000, 5_000 * 2 ** (pollErrors - 1)), state: next };
  }

  if (polled.type === "completed") return ingest(ctx, gen, model, state, polled.outputs, providerId);
  if (polled.type === "failed") {
    return fail(ctx, gen, model, state, new ProviderError(polled.error || "The provider reported a failure", polled.retryable ?? false));
  }
  const polls = (state.polls ?? 0) + 1;
  const progress = Math.min(0.9, polled.progress !== undefined ? 0.08 + 0.82 * Math.max(0, Math.min(1, polled.progress)) : estimatedProgress(model, gen.kind, elapsed));
  const message = polled.message ?? "Generating";
  const next: RunState = { ...state, polls, pollErrors: 0, providerState: polled.state ?? state.providerState ?? {} };
  if (!(await updateActive(gen.id, { progress, statusMessage: message }))) return { status: "done", result: { skipped: "inactive" } };
  emit(gen, { status: "running", progress, message });
  const backoff = Math.min(MAX_POLL_MS, DEFAULT_POLL_MS * 1.25 ** polls);
  return { status: "wait", delayMs: Math.max(200, Math.min(MAX_POLL_MS, polled.pollAfterMs ?? backoff)), state: next, progress };
}

/** Permanent failure: mark failed, refund, notify. */
export async function onGenerationFinalFailure(ctx: JobContext<GenerationJobPayload>, error: string): Promise<void> {
  const gen = await loadGeneration(String(ctx.payload.generationId ?? ""));
  if (!gen) return;
  await cleanupInputCache(gen.id);
  if (TERMINAL.has(gen.status)) return;
  const message = error || "Generation failed";
  const marked = await updateActive(gen.id, { status: "failed", error: message, statusMessage: null, completedAt: new Date() });
  if (!marked) return;
  await refundRef(gen.userId, "generation", gen.id, "Refund: generation failed");
  // Outputs saved before a failed ingest would be orphans in the library.
  await discardPartialOutputs(gen.id);
  emit(gen, { status: "failed", error: message });
}
