import "server-only";
/**
 * Provider adapter: generation through the user's own connected MCP servers
 * (Settings → Connections), e.g. their Higgsfield account (research 04 §6–§7).
 *
 * Route endpoint: "<server>:<model>" — server "higgsfield" (preset host) or "any" (first
 * connected server exposing a matching tool); model is the server's model id (may be
 * empty for generic servers). Route params are merged into the tool's params; keys
 * starting with "_" are adapter options (`_imageRole`).
 *
 * MCP generate tools are NOT idempotent and have no cancel, so submits are guarded by a
 * per-generation marker in app_settings: a second submit for the same generation never
 * calls the tool again. A clean refusal clears the marker; any ambiguous failure (timeout,
 * transport error) fails the generation without retry and tells the user to check their
 * account (research 04 §7.6 rule 2).
 */
import { eq, sql } from "drizzle-orm";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { db } from "@/server/db";
import { appSettings, type McpConnectionRow } from "@/server/db/schema";
import { callMcpTool, McpAuthRequiredError, toolResultJson, toolResultText } from "@/server/mcp/client";
import { generationConnections } from "@/server/mcp/connections";
import { presetForUrl } from "@/server/mcp/presets";
import { TASK_MODALITY, type Modality } from "@/lib/types/generation";
import { registerProvider } from "../registry";
import {
  ProviderError,
  type PollResult,
  type ProviderAdapter,
  type ProviderContext,
  type ProviderOutput,
  type ProviderRequest,
  type ResolvedInput,
  type SubmitResult,
} from "../types";
import {
  buildGenericArgs,
  buildHiggsfieldArgs,
  detectFlavor,
  extractJobIds,
  extractMediaUrls,
  extractStatus,
  findStatusTool,
  isCleanRefusal,
  mapTaskToTool,
  mediaKindFromUrl,
  statusIdArg,
  type ArgValues,
  type CachedTool,
  type HiggsfieldMedia,
  type ServerFlavor,
} from "./mapping";

export * from "./mapping";

const LABEL = "MCP";
const SUBMIT_TIMEOUT_MS = 120_000;
const POLL_TIMEOUT_MS = 60_000;
const MEDIA_TIMEOUT_MS = 120_000;

export function parseMcpEndpoint(endpoint: string): { server: string; model: string } {
  const i = endpoint.indexOf(":");
  if (i < 0) return { server: "any", model: endpoint };
  return { server: endpoint.slice(0, i) || "any", model: endpoint.slice(i + 1) };
}

/** Choose the user's connection for a route + the tool that serves the request kind. */
export function pickConnection(
  connections: Array<Pick<McpConnectionRow, "id" | "url" | "toolsCache" | "name">>,
  req: Pick<ProviderRequest, "kind" | "route">,
): { connection: Pick<McpConnectionRow, "id" | "url" | "toolsCache" | "name">; flavor: ServerFlavor; tool: CachedTool } | null {
  const { server } = parseMcpEndpoint(req.route.endpoint);
  for (const c of connections) {
    if (server !== "any" && presetForUrl(c.url)?.key !== server) continue;
    const flavor = detectFlavor(c.url, c.toolsCache);
    const tool = mapTaskToTool(req.kind, c.toolsCache, flavor);
    if (tool) return { connection: c, flavor, tool };
  }
  return null;
}

// ---------------------------------------------------------------------------------------
// Submit guard (no automatic resubmission of non-idempotent tools)
// ---------------------------------------------------------------------------------------
interface SubmitMarker {
  status: "submitting" | "submitted";
  connectionId: string;
  jobIds?: string[];
  at: number;
}

const markerKey = (generationId: string) => `mcp-submit:${generationId}`;

async function claimSubmit(generationId: string, connectionId: string): Promise<SubmitMarker | null> {
  const value: SubmitMarker = { status: "submitting", connectionId, at: Date.now() };
  const inserted = await db.insert(appSettings).values({ key: markerKey(generationId), value }).onConflictDoNothing().returning({ key: appSettings.key });
  if (inserted.length) return null;
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, markerKey(generationId))).limit(1);
  return (row?.value as SubmitMarker | undefined) ?? null;
}

async function markSubmitted(generationId: string, connectionId: string, jobIds: string[]): Promise<void> {
  const value: SubmitMarker = { status: "submitted", connectionId, jobIds, at: Date.now() };
  await db.update(appSettings).set({ value, updatedAt: sql`now()` }).where(eq(appSettings.key, markerKey(generationId)));
}

async function releaseSubmit(generationId: string): Promise<void> {
  await db.delete(appSettings).where(eq(appSettings.key, markerKey(generationId)));
}

// ---------------------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------------------
function mediaType(input: ResolvedInput): "image" | "video" | "audio" {
  return input.kind === "video" ? "video" : input.kind === "audio" ? "audio" : "image";
}

function firstString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v) return v;
  }
  return undefined;
}

/** Turn one of our inputs into a confirmed Higgsfield media_id (import by URL or upload). */
async function higgsfieldMediaId(connectionId: string, input: ResolvedInput, ctx: ProviderContext): Promise<string> {
  const type = mediaType(input);
  if (ctx.appUrlIsPublic && input.appUrl.startsWith("https://")) {
    const res = await callMcpTool(connectionId, "media_import_url", { url: input.appUrl, type }, { timeoutMs: MEDIA_TIMEOUT_MS, signal: ctx.signal });
    const body = toolResultJson(res);
    const id = firstString(body, ["media_id", "id"]) ?? firstString((body.media as Record<string, unknown>) ?? {}, ["media_id", "id"]);
    if (res.isError || !id) throw new ProviderError(`${LABEL}: media import failed: ${toolResultText(res) || "no media id"}`, false);
    return id;
  }
  const ext = input.mime.split("/")[1]?.replace("jpeg", "jpg").replace(/[^a-z0-9]/g, "") || "bin";
  const up = await callMcpTool(connectionId, "media_upload", { filename: `${input.assetId}.${ext}`, content_type: input.mime }, { timeoutMs: MEDIA_TIMEOUT_MS, signal: ctx.signal });
  const upBody = toolResultJson(up);
  const first = (Array.isArray(upBody.uploads) ? upBody.uploads[0] : upBody) as Record<string, unknown> | undefined;
  const mediaId = first ? firstString(first, ["media_id", "id"]) : undefined;
  const uploadUrl = first ? firstString(first, ["upload_url", "uploadUrl"]) : undefined;
  if (up.isError || !mediaId || !uploadUrl) throw new ProviderError(`${LABEL}: media upload could not start: ${toolResultText(up) || "no upload URL"}`, false);
  const bytes = await ctx.readInput(input);
  let put: Response;
  try {
    put = await fetch(uploadUrl, { method: "PUT", body: new Uint8Array(bytes), headers: { "content-type": input.mime }, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(MEDIA_TIMEOUT_MS)]) });
  } catch (err) {
    throw new ProviderError(`${LABEL}: media upload failed (${err instanceof Error ? err.message : String(err)})`, true);
  }
  if (!put.ok) throw new ProviderError(`${LABEL}: media upload failed with HTTP ${put.status}`, put.status >= 500);
  const confirm = await callMcpTool(connectionId, "media_confirm", { media_id: mediaId, type }, { timeoutMs: MEDIA_TIMEOUT_MS, signal: ctx.signal });
  if (confirm.isError) throw new ProviderError(`${LABEL}: media confirm failed: ${toolResultText(confirm)}`, false);
  return mediaId;
}

/** Our input roles → Higgsfield media roles (research 04 §6.4 `medias[].roles`). */
function higgsfieldRole(input: ResolvedInput, modality: Modality, imageRole: string | undefined): string | null {
  switch (input.role) {
    case "start_frame":
      return "start_image";
    case "end_frame":
      return "end_image";
    case "source_image":
      return modality === "video" ? "start_image" : (imageRole ?? "image_references");
    case "mask":
      return null;
    default:
      if (input.kind === "video") return "video_references";
      if (input.kind === "audio") return "audio_references";
      if (input.kind === "image") return imageRole ?? "image_references";
      return null;
  }
}

async function genericInputUrl(input: ResolvedInput, ctx: ProviderContext): Promise<string> {
  if (ctx.appUrlIsPublic) return input.appUrl;
  if (input.kind === "image") return ctx.dataUri(input);
  throw new ProviderError(`${LABEL}: ${input.kind} inputs need a public APP_URL so the MCP server can fetch them`, false);
}

async function genericValues(req: ProviderRequest, model: string, ctx: ProviderContext): Promise<ArgValues> {
  const byRole = (...roles: ResolvedInput["role"][]) => req.inputs.find((i) => roles.includes(i.role));
  const start = byRole("start_frame", "source_image");
  const end = byRole("end_frame");
  const refs = req.inputs.filter((i) => i.kind === "image" && (i.role === "reference" || i.role === "style" || i.role === "face"));
  const video = req.inputs.find((i) => i.kind === "video");
  const audio = req.inputs.find((i) => i.kind === "audio");
  const mask = byRole("mask");
  return {
    prompt: req.prompt || undefined,
    negativePrompt: req.negativePrompt,
    model: model || undefined,
    aspectRatio: req.aspectRatio,
    resolution: req.resolution,
    durationSec: TASK_MODALITY[req.kind] === "video" ? req.durationSec : undefined,
    seed: req.params.seed,
    audio: req.params.audio,
    text: req.params.text,
    voiceId: req.params.voiceId,
    startImage: start && start.kind === "image" ? await genericInputUrl(start, ctx) : undefined,
    endImage: end ? await genericInputUrl(end, ctx) : undefined,
    images: refs.length ? await Promise.all(refs.slice(0, 8).map((r) => genericInputUrl(r, ctx))) : undefined,
    video: video ? await genericInputUrl(video, ctx) : undefined,
    audioUrl: audio ? await genericInputUrl(audio, ctx) : undefined,
    mask: mask ? await genericInputUrl(mask, ctx) : undefined,
  };
}

function routeExtras(params: Record<string, unknown> | undefined): { extra: Record<string, unknown>; imageRole?: string } {
  const extra: Record<string, unknown> = {};
  let imageRole: string | undefined;
  for (const [k, v] of Object.entries(params ?? {})) {
    if (k === "_imageRole" && typeof v === "string") imageRole = v;
    else if (!k.startsWith("_")) extra[k] = v;
  }
  return { extra, imageRole };
}

// ---------------------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------------------
function outputsFrom(body: unknown, modality: Modality): ProviderOutput[] {
  return extractMediaUrls(body).map((url) => ({ kind: mediaKindFromUrl(url, modality), url }));
}

/** Inline media blocks (image/audio content) of a synchronous tool result. */
function inlineOutputs(content: Array<{ type: string; data?: string; mimeType?: string; uri?: string }> | undefined): ProviderOutput[] {
  const out: ProviderOutput[] = [];
  for (const b of content ?? []) {
    if ((b.type === "image" || b.type === "audio") && b.data) {
      out.push({ kind: b.type, data: Buffer.from(b.data, "base64"), mime: b.mimeType });
    } else if (b.type === "resource_link" && b.uri?.startsWith("https://")) {
      out.push({ kind: b.mimeType?.startsWith("video") ? "video" : b.mimeType?.startsWith("audio") ? "audio" : "image", url: b.uri, mime: b.mimeType });
    }
  }
  return out;
}

function clampPoll(seconds: unknown): number {
  const s = typeof seconds === "number" && Number.isFinite(seconds) ? seconds : 6;
  return Math.min(30, Math.max(1, s)) * 1000;
}

// ---------------------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------------------
interface McpState extends Record<string, unknown> {
  connectionId: string;
  flavor: ServerFlavor;
  statusTool: string | null;
  statusArg: string;
  jobIds: string[];
}

async function submit(req: ProviderRequest, ctx: ProviderContext): Promise<SubmitResult> {
  const connections = await generationConnections(ctx.userId);
  if (!connections.length) throw new ProviderError("No MCP server is connected for generation (Settings → Connections)", false, 401);
  const picked = pickConnection(connections, req);
  const { server, model } = parseMcpEndpoint(req.route.endpoint);
  if (!picked) {
    throw new ProviderError(
      server === "any" ? `None of your MCP servers has a tool for ${req.kind}` : `Your ${server} MCP connection has no tool for ${req.kind} (try Sync in Settings → Connections)`,
      false,
    );
  }
  const { connection, flavor, tool } = picked;
  const modality = TASK_MODALITY[req.kind];
  const { extra, imageRole } = routeExtras(req.route.params);

  // 1) Prepare arguments (media uploads are safe to repeat, so they happen before the guard).
  let args: Record<string, unknown>;
  if (flavor === "higgsfield") {
    const medias: HiggsfieldMedia[] = [];
    for (const input of req.inputs) {
      const role = higgsfieldRole(input, modality, imageRole);
      if (role) medias.push({ role, value: await higgsfieldMediaId(connection.id, input, ctx) });
    }
    if (tool.name === "upscale_video" || tool.name === "upscale_image") {
      const media = medias[0];
      if (!media) throw new ProviderError(`${LABEL}: upscaling needs a source`, false);
      args = { params: { ...(tool.name === "upscale_video" ? { video_id: media.value, provider: "topaz" } : { media_id: media.value }), ...(req.resolution ? { resolution: req.resolution } : {}), ...extra } };
    } else {
      if (!model) throw new ProviderError(`${LABEL}: route ${req.route.endpoint} names no Higgsfield model`, false);
      args = buildHiggsfieldArgs({
        model,
        modality,
        prompt: req.prompt,
        aspectRatio: req.aspectRatio,
        resolution: req.resolution,
        durationSec: req.durationSec,
        seed: req.params.seed,
        audio: req.params.audio,
        medias,
        extra,
        context: `${req.kind} for a studio project`,
      });
    }
  } else {
    const built = buildGenericArgs(tool.inputSchema, await genericValues(req, model, ctx));
    if (built.missing.length) throw new ProviderError(`${LABEL}: ${tool.name} needs ${built.missing.join(", ")}, which this request can't provide`, false);
    args = { ...built.args, ...extra };
  }

  // 2) Guard: never call a generate tool twice for one generation.
  const prior = await claimSubmit(ctx.generationId, connection.id);
  const statusTool = findStatusTool(connection.toolsCache, flavor);
  const baseState = (jobIds: string[], connectionId: string): McpState => ({
    connectionId,
    flavor,
    statusTool: statusTool?.name ?? null,
    statusArg: flavor === "higgsfield" ? "jobId" : statusIdArg(statusTool?.inputSchema),
    jobIds,
  });
  if (prior) {
    if (prior.status === "submitted" && prior.jobIds?.length) {
      return { type: "pending", externalId: prior.jobIds[0]!, state: baseState(prior.jobIds, prior.connectionId), pollAfterMs: 2_000 };
    }
    throw new ProviderError(
      "The earlier submission to your MCP server may or may not have started (no answer was received). It was not resubmitted automatically, to avoid a double charge — check your generations on that service, then try again.",
      false,
    );
  }

  // 3) Submit exactly once.
  let res;
  try {
    res = await callMcpTool(connection.id, tool.name, args, { timeoutMs: SUBMIT_TIMEOUT_MS, signal: ctx.signal });
  } catch (err) {
    const code = err instanceof McpError ? err.code : undefined;
    if (err instanceof McpAuthRequiredError || isCleanRefusal({ code })) {
      await releaseSubmit(ctx.generationId);
      throw new ProviderError(`${LABEL}: ${err instanceof Error ? err.message : String(err)}`, false, err instanceof McpAuthRequiredError ? 401 : 400);
    }
    throw new ProviderError(
      `${LABEL}: no answer from ${connection.name} (${err instanceof Error ? err.message : String(err)}). The job may still have started — it was not resubmitted automatically; check that service before retrying.`,
      false,
    );
  }
  const body = toolResultJson(res);
  if (res.isError || (typeof body.error === "string" && body.error)) {
    const text = (typeof body.error === "string" && body.error) || toolResultText(res) || "the server refused the request";
    if (isCleanRefusal({ isErrorText: text }) || res.isError) await releaseSubmit(ctx.generationId);
    throw new ProviderError(`${LABEL}: ${text}`.slice(0, 800), false);
  }

  // 4) Synchronous media in the answer → done.
  const immediate = [...outputsFrom(body, modality), ...inlineOutputs(res.content as Array<{ type: string; data?: string; mimeType?: string; uri?: string }>)];
  const jobIds = extractJobIds(body);
  const status = extractStatus(body);
  if (immediate.length && (!jobIds.length || status?.status === "completed" || !statusTool)) {
    await releaseSubmit(ctx.generationId);
    return { type: "completed", outputs: immediate };
  }
  if (!jobIds.length) {
    await releaseSubmit(ctx.generationId);
    throw new ProviderError(`${LABEL}: ${tool.name} returned neither media nor a job id: ${toolResultText(res).slice(0, 300)}`, false);
  }
  await markSubmitted(ctx.generationId, connection.id, jobIds);
  if (!statusTool) throw new ProviderError(`${LABEL}: ${connection.name} returned job ${jobIds[0]} but has no status tool to follow it`, false);
  return { type: "pending", externalId: jobIds[0]!, state: baseState(jobIds, connection.id), pollAfterMs: 4_000 };
}

async function poll(req: ProviderRequest, externalId: string, state: Record<string, unknown>, ctx: ProviderContext): Promise<PollResult> {
  const s = state as Partial<McpState>;
  if (!s.connectionId || !s.statusTool) return { type: "failed", error: `${LABEL}: lost track of job ${externalId}`, retryable: false };
  const modality = TASK_MODALITY[req.kind];
  const args: Record<string, unknown> = s.flavor === "higgsfield" ? { jobId: externalId, sync: false, raw_data: false } : { [s.statusArg ?? "jobId"]: externalId };
  let res;
  try {
    res = await callMcpTool(s.connectionId, s.statusTool, args, { timeoutMs: POLL_TIMEOUT_MS, signal: ctx.signal });
  } catch (err) {
    if (err instanceof McpAuthRequiredError) return { type: "failed", error: err.message, retryable: false };
    // Reads are safe to repeat: keep polling.
    return { type: "pending", message: `Waiting for the MCP server (${err instanceof Error ? err.message : String(err)})`, pollAfterMs: 15_000 };
  }
  const body = toolResultJson(res);
  if (res.isError) {
    const retryable = body.retryable === true;
    if (retryable) return { type: "pending", message: toolResultText(res).slice(0, 200), pollAfterMs: 10_000 };
    await releaseSubmit(ctx.generationId);
    return { type: "failed", error: `${LABEL}: ${toolResultText(res) || "status check failed"}`.slice(0, 800), retryable: false };
  }
  const status = extractStatus(body);
  if (status?.status === "failed") {
    await releaseSubmit(ctx.generationId);
    const reason =
      status.raw === "nsfw" ? "The service's content filter blocked this result" : status.raw === "ip_detected" ? "The service flagged possible protected content (ip_detected); release it on that service if appropriate" : `Job ${status.raw}`;
    const detail = typeof body.error === "string" ? `: ${body.error}` : "";
    return { type: "failed", error: `${LABEL}: ${reason}${detail}`.slice(0, 800), retryable: false };
  }
  const outputs = outputsFrom(body, modality);
  if (status?.status === "completed" || (!status && outputs.length)) {
    if (!outputs.length) return { type: "failed", error: `${LABEL}: job finished without a downloadable result`, retryable: false };
    await releaseSubmit(ctx.generationId);
    return { type: "completed", outputs };
  }
  const progress = typeof body.progress === "number" ? Math.max(0, Math.min(1, body.progress > 1 ? body.progress / 100 : body.progress)) : undefined;
  return { type: "pending", message: status?.raw, ...(progress !== undefined ? { progress } : {}), pollAfterMs: clampPoll(body.poll_after_seconds) };
}

export const mcpAdapter: ProviderAdapter = {
  info: {
    id: "mcp",
    label: "Your MCP servers",
    description: "Generate with the models of an account you connect over MCP (e.g. your Higgsfield plan). Uses that service's own credits.",
    website: "https://modelcontextprotocol.io",
    docsUrl: "https://modelcontextprotocol.io/docs/learn/client-concepts",
    credentialFields: [],
    envVars: [],
  },
  // Connections are per user (see syncMcpCredentialMarker); there is no platform key.
  envCredentials: () => null,
  submit,
  poll,
  async testCredentials() {
    return { ok: true, message: "MCP servers are tested from Settings → Connections (Sync)." };
  },
};

registerProvider(mcpAdapter);

export default mcpAdapter;
