import "server-only";
/**
 * Provider adapter: self-hosted ComfyUI (COMFYUI_URL). Submits a bundled API-format
 * workflow (route endpoint = workflow id, see ./workflow.ts) with POST /prompt using a
 * deterministic prompt_id derived from our generation id (a retried submit is idempotent),
 * uploads image inputs via /upload/image, polls /history/{id} (falls back to /queue), and
 * downloads outputs through /view. An optional API key is sent as a Bearer token for
 * deployments behind an authenticating proxy.
 */
import { createHash } from "node:crypto";
import { env } from "@/server/env";
import { firstInput, providerFetch, providerFetchBuffer, providerFetchJson, requireField, startFrame, testWith } from "@/server/credentials/fetch";
import { registerProvider } from "../registry";
import { ProviderError, type PollResult, type ProviderAdapter, type ProviderContext, type ProviderOutput, type ProviderRequest, type ResolvedInput, type SubmitResult } from "../types";
import { WORKFLOWS, buildWorkflow, collectOutputFiles, type FileRef } from "./workflow";

export { WORKFLOWS, buildWorkflow, collectOutputFiles, setInputsByTitle, removeByTitle, videoDims, frameCount } from "./workflow";

const LABEL = "ComfyUI";

function baseUrl(credentials: Record<string, string>): string {
  return requireField(credentials, "url", LABEL).replace(/\/+$/, "");
}

function authHeaders(credentials: Record<string, string>): Record<string, string> {
  const key = credentials.apiKey?.trim();
  return key ? { authorization: `Bearer ${key}` } : {};
}

/** Canonical lowercase UUID derived from our generation id (ComfyUI requires UUID prompt ids). */
export function comfyPromptId(generationId: string): string {
  const h = createHash("sha256").update(`comfyui:${generationId}`).digest("hex");
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Stable small integer seed from the generation id when the user gave none. */
function seedFor(req: ProviderRequest, generationId: string): number {
  if (req.params.seed !== undefined) return req.params.seed;
  return parseInt(createHash("sha256").update(generationId).digest("hex").slice(0, 8), 16);
}

async function upload(input: ResolvedInput, ctx: ProviderContext, name: string): Promise<string> {
  const bytes = await ctx.readInput(input);
  const form = new FormData();
  const ext = input.mime.split("/")[1]?.replace("jpeg", "jpg") ?? "png";
  form.append("image", new Blob([new Uint8Array(bytes)], { type: input.mime || "image/png" }), `${name}.${ext}`);
  form.append("type", "input");
  form.append("subfolder", "everreel");
  form.append("overwrite", "true");
  const r = await providerFetchJson<{ name: string; subfolder?: string }>(`${baseUrl(ctx.credentials)}/upload/image`, {
    label: LABEL,
    method: "POST",
    headers: authHeaders(ctx.credentials),
    body: form,
    signal: ctx.signal,
    timeoutMs: 120_000,
  });
  return r.subfolder ? `${r.subfolder}/${r.name}` : r.name;
}

interface HistoryEntry {
  outputs?: Record<string, Record<string, unknown>>;
  status?: { status_str?: string; completed?: boolean; messages?: Array<[string, Record<string, unknown>]> };
}

function mimeFor(f: FileRef): { kind: ProviderOutput["kind"]; mime: string } {
  const ext = f.filename.split(".").pop()?.toLowerCase() ?? "";
  if (["mp4", "webm", "mov", "mkv", "gif"].includes(ext)) return { kind: "video", mime: ext === "gif" ? "image/gif" : ext === "webm" ? "video/webm" : ext === "mov" ? "video/quicktime" : "video/mp4" };
  if (["wav", "mp3", "flac", "ogg", "m4a"].includes(ext)) return { kind: "audio", mime: ext === "mp3" ? "audio/mpeg" : `audio/${ext}` };
  return { kind: "image", mime: ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png" };
}

function executionError(entry: HistoryEntry): string {
  for (const [type, data] of entry.status?.messages ?? []) {
    if (type === "execution_error") return `${String(data.node_type ?? "node")}: ${String(data.exception_message ?? "error")}`.slice(0, 600);
    if (type === "execution_interrupted") return "execution interrupted";
  }
  return "execution error";
}

const comfyAdapter: ProviderAdapter = {
  info: {
    id: "comfyui",
    label: "ComfyUI (self-hosted)",
    description: "Run bundled open-source video workflows (Wan 2.2 first/last frame, LTX-Video) on your own ComfyUI server.",
    website: "https://www.comfy.org",
    docsUrl: "https://docs.comfy.org/development/comfyui-server/comms_routes",
    credentialFields: [
      { key: "url", label: "Server URL", secret: false, placeholder: "http://127.0.0.1:8188", help: "Must be reachable from this app's worker." },
      { key: "apiKey", label: "API key / proxy token", secret: true, optional: true, help: "Sent as a Bearer token when your server is behind an authenticating proxy." },
    ],
    envVars: ["COMFYUI_URL", "COMFYUI_API_KEY"],
  },

  envCredentials() {
    if (!env.COMFYUI_URL) return null;
    return { url: env.COMFYUI_URL, ...(env.COMFYUI_API_KEY ? { apiKey: env.COMFYUI_API_KEY } : {}) };
  },

  async submit(req, ctx): Promise<SubmitResult> {
    const template = WORKFLOWS[req.route.endpoint];
    if (!template) throw new ProviderError(`Unknown ComfyUI workflow "${req.route.endpoint}"`, false);
    const promptId = comfyPromptId(ctx.generationId);
    const start = startFrame(req.inputs);
    const end = firstInput(req.inputs, "end_frame");
    const [startImage, endImage] = await Promise.all([
      start ? upload(start, ctx, `${ctx.generationId}-start`) : Promise.resolve(undefined),
      end ? upload(end, ctx, `${ctx.generationId}-end`) : Promise.resolve(undefined),
    ]);
    let workflow;
    try {
      workflow = buildWorkflow(template, {
        prompt: req.prompt,
        negativePrompt: req.negativePrompt,
        seed: seedFor(req, ctx.generationId),
        aspectRatio: req.aspectRatio,
        resolution: req.resolution,
        durationSec: req.durationSec,
        steps: req.params.steps,
        startImage,
        endImage,
        filenamePrefix: `everreel/${ctx.generationId}`,
      });
    } catch (err) {
      throw new ProviderError(err instanceof Error ? err.message : String(err), false);
    }
    const res = await fetch(`${baseUrl(ctx.credentials)}/prompt`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders(ctx.credentials) },
      body: JSON.stringify({ prompt: workflow, prompt_id: promptId, client_id: "everreel" }),
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(60_000)]),
    }).catch((err: unknown) => {
      throw new ProviderError(`${LABEL}: cannot reach server (${err instanceof Error ? err.message : String(err)})`, true);
    });
    const body = (await res.json().catch(() => ({}))) as { prompt_id?: string; error?: unknown; node_errors?: unknown };
    if (!res.ok) {
      // A duplicate prompt_id means our earlier (retried) submit already queued it.
      const errText = JSON.stringify(body.error ?? body).slice(0, 600);
      if (!/already|duplicate|exists/i.test(errText)) {
        throw new ProviderError(`${LABEL} rejected the workflow (${res.status}): ${errText} ${JSON.stringify(body.node_errors ?? {}).slice(0, 400)}`, res.status >= 500);
      }
    }
    return { type: "pending", externalId: body.prompt_id ?? promptId, pollAfterMs: 5_000 };
  },

  async poll(_req, externalId, _state, ctx): Promise<PollResult> {
    const base = baseUrl(ctx.credentials);
    const headers = authHeaders(ctx.credentials);
    const history = await providerFetchJson<Record<string, HistoryEntry>>(`${base}/history/${encodeURIComponent(externalId)}`, { label: LABEL, headers, signal: ctx.signal });
    const entry = history[externalId];
    if (!entry) {
      const queue = await providerFetchJson<{ queue_running?: unknown[][]; queue_pending?: unknown[][] }>(`${base}/queue`, { label: LABEL, headers, signal: ctx.signal });
      const running = (queue.queue_running ?? []).some((q) => q[1] === externalId);
      const pending = (queue.queue_pending ?? []).some((q) => q[1] === externalId);
      if (running) return { type: "pending", message: "Rendering on ComfyUI", pollAfterMs: 5_000 };
      if (pending) return { type: "pending", progress: 0, message: `Queued on ComfyUI (${queue.queue_pending?.length ?? 0} waiting)`, pollAfterMs: 8_000 };
      return { type: "failed", error: "ComfyUI lost the prompt (server restarted or history cleared)", retryable: true };
    }
    if (entry.status?.status_str === "error") return { type: "failed", error: `ComfyUI: ${executionError(entry)}`, retryable: false };
    if (!entry.status?.completed) return { type: "pending", message: "Rendering on ComfyUI", pollAfterMs: 5_000 };
    const files = collectOutputFiles(entry.outputs);
    if (!files.length) return { type: "failed", error: "ComfyUI finished without output files (check the SaveVideo node)", retryable: false };
    const outputs: ProviderOutput[] = [];
    for (const f of files) {
      const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder, type: f.type });
      const { data } = await providerFetchBuffer(`${base}/view?${q}`, { label: LABEL, headers, signal: ctx.signal });
      const { kind, mime } = mimeFor(f);
      outputs.push({ kind, data, mime });
    }
    return { type: "completed", outputs };
  },

  async cancel(_req, externalId, ctx) {
    const base = baseUrl(ctx.credentials);
    const headers = { "content-type": "application/json", ...authHeaders(ctx.credentials) };
    await providerFetch(`${base}/queue`, { label: LABEL, method: "POST", headers, body: JSON.stringify({ delete: [externalId] }), signal: ctx.signal });
    // /interrupt only stops the currently running prompt; target it explicitly.
    await providerFetch(`${base}/interrupt`, { label: LABEL, method: "POST", headers, body: JSON.stringify({ prompt_id: externalId }), signal: ctx.signal }).catch(() => undefined);
  },

  async testCredentials(credentials) {
    return testWith(async () => {
      const stats = await providerFetchJson<{ system?: { comfyui_version?: string }; devices?: Array<{ name?: string }> }>(`${baseUrl(credentials)}/system_stats`, {
        label: LABEL,
        headers: authHeaders(credentials),
        timeoutMs: 10_000,
      });
      return `Connected to ComfyUI ${stats.system?.comfyui_version ?? ""}${stats.devices?.[0]?.name ? ` on ${stats.devices[0].name}` : ""}`.trim();
    });
  },
};

registerProvider(comfyAdapter);

export default comfyAdapter;
