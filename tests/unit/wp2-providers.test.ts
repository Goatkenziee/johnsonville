/**
 * WP2: provider adapters with `fetch` mocked (no network): fal queue URL handling (the
 * status / result URLs returned by submit are used verbatim), COMPLETED-with-error, input
 * hosting (data URI vs storage upload), credential host guard; Higgsfield idempotent submit,
 * status interpretation and Standard Webhooks signature verification; Replicate output
 * handling; ElevenLabs voice picking.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ModelDef, ModelRoute } from "@/lib/models/types";
import type { ProviderContext, ProviderRequest, ResolvedInput } from "@/server/providers/types";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "wp2-providers-"));
process.env.DATA_DIR = dataDir;
process.env.WORKER_MODE = "off";

type Fal = typeof import("@/server/providers/fal");
type Hf = typeof import("@/server/providers/higgsfield");
type Rep = typeof import("@/server/providers/replicate");
type Voices = typeof import("@/server/providers/elevenlabs/voices");
type Models = typeof import("@/lib/models");
let fal: Fal;
let hf: Hf;
let rep: Rep;
let voices: Voices;
let models: Models;

beforeAll(async () => {
  fal = await import("@/server/providers/fal");
  hf = await import("@/server/providers/higgsfield");
  rep = await import("@/server/providers/replicate");
  voices = await import("@/server/providers/elevenlabs/voices");
  models = await import("@/lib/models");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

/** Install a fetch mock answering by (method, url) and recording every call. */
function mockFetch(handler: (call: Call) => Response | Promise<Response>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => (headers[k] = v));
    const call: Call = { url, method: (init.method ?? "GET").toUpperCase(), headers, body: typeof init.body === "string" ? init.body : undefined };
    calls.push(call);
    return handler(call);
  });
  return calls;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function writeFile(name: string, bytes: number): string {
  const p = path.join(dataDir, name);
  fs.writeFileSync(p, Buffer.alloc(bytes, 7));
  return p;
}

function ctxFor(credentials: Record<string, string>, opts: { public?: boolean } = {}): ProviderContext {
  return {
    userId: "usr_1",
    generationId: "gen_123",
    credentials,
    signal: new AbortController().signal,
    appUrlIsPublic: opts.public ?? false,
    webhookUrl: "https://studio.example.com/api/webhooks/fal?job=job_1&sig=abc",
    readInput: async (i) => fs.readFileSync(i.localPath),
    dataUri: async (i) => `data:${i.mime};base64,${fs.readFileSync(i.localPath).toString("base64")}`,
    log: () => undefined,
  };
}

function reqFor(modelId: string, kind: ProviderRequest["kind"], endpoint?: string, inputs: ResolvedInput[] = []): ProviderRequest {
  const model = models.getModel(modelId)!;
  const route: ModelRoute = endpoint ? model.routes.find((r) => r.endpoint === endpoint)! : model.routes.find((r) => r.kinds?.includes(kind))!;
  return { kind, model: model as ModelDef, route, params: { prompt: "a red fox", durationSec: 5 }, prompt: "a red fox", durationSec: 5, inputs };
}

function imageInput(localPath: string, role: ResolvedInput["role"] = "start_frame"): ResolvedInput {
  return { role, assetId: "ast_img", kind: "image", mime: "image/png", width: 1024, height: 768, localPath, appUrl: "https://studio.example.com/api/files/img.png?sig=1" };
}

// ---------------------------------------------------------------------------------------
describe("fal adapter", () => {
  const KEY = { key: "fal_id:fal_secret" };
  // Status / result routes live under the app base, NOT the endpoint path.
  const STATUS = "https://queue.fal.run/fal-ai/kling-video/requests/req-1/status";
  const RESPONSE = "https://queue.fal.run/fal-ai/kling-video/requests/req-1";
  const CANCEL = "https://queue.fal.run/fal-ai/kling-video/requests/req-1/cancel";

  it("submits to the endpoint and polls the returned URLs verbatim", async () => {
    let status: unknown = { status: "IN_QUEUE", queue_position: 2 };
    const calls = mockFetch((c) => {
      if (c.method === "POST" && c.url.startsWith("https://queue.fal.run/fal-ai/kling-video/v3/pro/text-to-video")) {
        return json({ status: "IN_QUEUE", request_id: "req-1", status_url: STATUS, response_url: RESPONSE, cancel_url: CANCEL, queue_position: 2 });
      }
      if (c.method === "GET" && c.url.startsWith(STATUS)) return json(status, status && (status as { status: string }).status === "COMPLETED" ? 200 : 202);
      if (c.method === "GET" && c.url === RESPONSE) return json({ video: { url: "https://v3.fal.media/files/out.mp4", content_type: "video/mp4", width: 1920, height: 1080, duration: 5 } });
      return json({ detail: "unexpected" }, 500);
    });

    const req = reqFor("kling-3", "text-to-video");
    const ctx = ctxFor(KEY, { public: true });
    const submitted = await fal.default.submit(req, ctx);
    expect(submitted.type).toBe("pending");
    if (submitted.type !== "pending") return;
    expect(submitted.externalId).toBe("req-1");
    expect(submitted.state).toMatchObject({ statusUrl: STATUS, responseUrl: RESPONSE, cancelUrl: CANCEL });

    const submitCall = calls[0]!;
    expect(submitCall.headers.authorization).toBe("Key fal_id:fal_secret");
    expect(submitCall.headers["x-fal-object-lifecycle-preference"]).toContain("expiration_duration_seconds");
    expect(new URL(submitCall.url).searchParams.get("fal_webhook")).toBe(ctx.webhookUrl);
    expect(JSON.parse(submitCall.body!)).toMatchObject({ prompt: "a red fox", duration: "5" });

    const queued = await fal.default.poll(req, "req-1", submitted.state!, ctx);
    expect(queued).toMatchObject({ type: "pending", message: expect.stringContaining("position 3") });
    expect(calls[1]!.url.startsWith(STATUS)).toBe(true);
    expect(new URL(calls[1]!.url).searchParams.get("logs")).toBe("1");

    status = { status: "IN_PROGRESS", logs: [{ message: "step 12/30" }] };
    const running = await fal.default.poll(req, "req-1", submitted.state!, ctx);
    expect(running.type).toBe("pending");
    if (running.type === "pending") expect(running.progress).toBeCloseTo(0.4);

    status = { status: "COMPLETED", logs: [] };
    const done = await fal.default.poll(req, "req-1", submitted.state!, ctx);
    expect(done).toMatchObject({ type: "completed", outputs: [{ kind: "video", url: "https://v3.fal.media/files/out.mp4", width: 1920, durationSec: 5 }] });
    const resultCall = calls.find((c) => c.url === RESPONSE)!;
    expect(resultCall.headers.authorization).toBe("Key fal_id:fal_secret");
    // Never the endpoint sub-path for status/result.
    expect(calls.some((c) => c.method === "GET" && c.url.includes("/v3/pro/"))).toBe(false);

    await fal.default.cancel!(req, "req-1", ctx);
    expect(calls.at(-1)).toMatchObject({ method: "PUT", url: CANCEL });
  });

  it("treats COMPLETED with an error as a failure (retryable for runner errors)", async () => {
    mockFetch(() => json({ status: "COMPLETED", error: "Runner disconnected", error_type: "runner_disconnected" }));
    const req = reqFor("kling-3", "text-to-video");
    const state = { requestId: "req-2", endpoint: req.route.endpoint, statusUrl: STATUS, responseUrl: RESPONSE, cancelUrl: CANCEL };
    const res = await fal.default.poll(req, "req-2", state, ctxFor(KEY));
    expect(res).toMatchObject({ type: "failed", retryable: true });

    mockFetch(() => json({ status: "COMPLETED", error: "content policy", error_type: "content_policy_violation" }));
    expect(await fal.default.poll(req, "req-2", state, ctxFor(KEY))).toMatchObject({ type: "failed", retryable: false });
  });

  it("maps HTTP errors to ProviderError (5xx / 429 retryable, 422 not)", async () => {
    const req = reqFor("kling-3", "text-to-video");
    mockFetch(() => json({ detail: [{ loc: ["body", "prompt"], msg: "field required", type: "missing" }] }, 422));
    await expect(fal.default.submit(req, ctxFor(KEY))).rejects.toMatchObject({ retryable: false, status: 422, message: expect.stringContaining("prompt: field required") });
    mockFetch(() => json({ detail: "busy" }, 503));
    await expect(fal.default.submit(req, ctxFor(KEY))).rejects.toMatchObject({ retryable: true, status: 503 });
    mockFetch(() => json({ detail: "slow down" }, 429));
    await expect(fal.default.submit(req, ctxFor(KEY))).rejects.toMatchObject({ retryable: true });
  });

  it("refuses to send the key to a non-fal status host", async () => {
    const calls = mockFetch(() => json({ status: "IN_QUEUE" }));
    const req = reqFor("kling-3", "text-to-video");
    const state = { requestId: "x", endpoint: req.route.endpoint, statusUrl: "https://evil.example.com/steal", responseUrl: RESPONSE, cancelUrl: CANCEL };
    await expect(fal.default.poll(req, "x", state, ctxFor(KEY))).rejects.toThrow(/Refusing to send fal credentials/);
    expect(calls).toHaveLength(0);
  });

  it("inlines small images as data URIs and uploads videos to fal storage", async () => {
    const img = writeFile("small.png", 2048);
    const vid = writeFile("clip.mp4", 4096);
    const calls = mockFetch((c) => {
      if (c.url.startsWith("https://rest.fal.ai/storage/upload/initiate")) return json({ upload_url: "https://storage.googleapis.com/fal/upload?sig=1", file_url: "https://v3.fal.media/files/clip.mp4" });
      if (c.method === "PUT") return new Response(null, { status: 200 });
      return json({ request_id: "req-9", status_url: STATUS, response_url: RESPONSE, cancel_url: CANCEL });
    });
    const req = reqFor("kling-4", "video-to-video", "kling/v4/video-to-video/edit", [
      { role: "source_video", assetId: "ast_vid", kind: "video", mime: "video/mp4", localPath: vid, appUrl: "http://localhost:3000/v.mp4" },
      imageInput(img, "reference"),
    ]);
    await fal.default.submit(req, ctxFor(KEY, { public: false }));
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.headers.authorization).toBeUndefined();
    const submit = calls.find((c) => c.url.startsWith("https://queue.fal.run/kling/v4/video-to-video/edit"))!;
    const body = JSON.parse(submit.body!);
    expect(body.video_url).toBe("https://v3.fal.media/files/clip.mp4");
    expect(body.image_urls[0]).toMatch(/^data:image\/png;base64,/);
    // Not public → no webhook (fal could not reach localhost).
    expect(new URL(submit.url).searchParams.get("fal_webhook")).toBeNull();
  });

  it("uses public app URLs directly when APP_URL is reachable", async () => {
    const img = writeFile("pub.png", 100);
    const calls = mockFetch(() => json({ request_id: "req-3", status_url: STATUS, response_url: RESPONSE, cancel_url: CANCEL }));
    await fal.default.submit(reqFor("kling-4", "image-to-video", "kling/v4/image-to-video", [imageInput(img)]), ctxFor(KEY, { public: true }));
    expect(JSON.parse(calls[0]!.body!).start_image_url).toBe("https://studio.example.com/api/files/img.png?sig=1");
  });

  it("extracts TTS word timings and STT transcripts", () => {
    const tts = fal.extractOutputs(
      { audio: { url: "https://v3.fal.media/a.mp3" }, timestamps: [{ text: "Hello", start: 0, end: 0.4 }, { text: "there", start: 0.5, end: 0.9 }] },
      "text-to-speech",
    );
    expect(tts[0]).toMatchObject({ kind: "audio" });
    expect(tts[1]).toMatchObject({ kind: "json", json: { words: [{ text: "Hello", startMs: 0, endMs: 400 }, { text: "there", startMs: 500, endMs: 900 }] } });
    const stt = fal.extractOutputs({ text: "hi you", language_code: "en", words: [{ text: "hi", start: 0, end: 0.2, type: "word" }, { text: " ", start: 0.2, end: 0.3, type: "spacing" }, { text: "you", start: 0.3, end: 0.6, type: "word" }] }, "speech-to-text");
    expect(stt[0]).toMatchObject({ kind: "text", text: "hi you" });
    expect((stt[1]!.json as { words: unknown[] }).words).toHaveLength(2);
    expect(fal.parseWordTimings({ characters: ["h", "i", " ", "y", "o"], character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4], character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5] })).toEqual([
      { text: "hi", startMs: 0, endMs: 200 },
      { text: "yo", startMs: 300, endMs: 500 },
    ]);
  });

  it("falls back to the app base path only when submit omits URLs", () => {
    expect(fal.falAppBase("fal-ai/kling-video/v3/pro/image-to-video")).toBe("fal-ai/kling-video");
    expect(fal.falAppBase("bytedance/seedance-2.5/us/image-to-video")).toBe("bytedance/seedance-2.5");
    expect(fal.falAppBase("workflows/acme/flow/run")).toBe("workflows/acme/flow");
  });
});

// ---------------------------------------------------------------------------------------
describe("higgsfield adapter", () => {
  const CREDS = { keyId: "kid", keySecret: "ksecret" };

  it("verifies Standard Webhooks signatures", () => {
    const secret = `whsec_${Buffer.from("super-secret-key-material").toString("base64")}`;
    const body = JSON.stringify({ request_id: "r1", status: "completed", payload: { video: { url: "https://cdn/x.mp4" } } });
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = hf.signStandardWebhook(secret, "msg_1", ts, body);
    const headers = new Headers({ "webhook-id": "msg_1", "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` });
    expect(hf.verifyHiggsfieldWebhook(headers, body, secret)).toBe(true);
    // Rotation: any of several signatures may match.
    expect(hf.verifyStandardWebhook({ id: "msg_1", timestamp: ts, signature: `v1,AAAA v1,${sig}`, body, secret })).toBe(true);
    expect(hf.verifyHiggsfieldWebhook(headers, `${body} `, secret)).toBe(false);
    expect(hf.verifyStandardWebhook({ id: "msg_2", timestamp: ts, signature: `v1,${sig}`, body, secret })).toBe(false);
    expect(hf.verifyStandardWebhook({ id: "msg_1", timestamp: ts, signature: `v2,${sig}`, body, secret })).toBe(false);
    const old = String(Math.floor(Date.now() / 1000) - 600);
    expect(hf.verifyStandardWebhook({ id: "msg_1", timestamp: old, signature: `v1,${hf.signStandardWebhook(secret, "msg_1", old, body)}`, body, secret })).toBe(false);
    expect(hf.parseHiggsfieldWebhook(body)?.request_id).toBe("r1");
    expect(hf.parseHiggsfieldWebhook("not json")).toBeNull();
  });

  it("submits with Key auth + Idempotency-Key, uploads inputs when the app is private, and polls", async () => {
    const img = writeFile("hf.png", 500);
    let statusBody: unknown = { status: "in_progress" };
    const calls = mockFetch((c) => {
      if (c.url === "https://api.higgsfield.ai/files/generate-upload-url") {
        return json({ public_url: "https://cdn.higgsfield.ai/input/a.png", upload_url: "https://s3.example.com/presigned", content_type: "image/png", upload_headers: { "Content-Type": "image/png", "x-amz-tagging": "retention=temporary" } });
      }
      if (c.method === "PUT") return new Response(null, { status: 200 });
      if (c.url.startsWith("https://api.higgsfield.ai/bytedance/seedance-2.5/image-to-video")) return json({ status: "queued", request_id: "hf-1" }, 200, { "x-correlation-id": "corr-1" });
      if (c.url === "https://api.higgsfield.ai/requests/hf-1/status") return json(statusBody);
      return json({ detail: "nope" }, 404);
    });
    const model = models.getModel("seedance-2.5")!;
    const route = model.routes.find((r) => r.provider === "higgsfield" && r.kinds?.includes("image-to-video"))!;
    const req: ProviderRequest = { kind: "image-to-video", model, route, params: { prompt: "waves", durationSec: 6, negativePrompt: "blur" }, prompt: "waves", durationSec: 6, inputs: [imageInput(img)] };
    const ctx = ctxFor(CREDS, { public: false });
    const sub = await hf.default.submit(req, ctx);
    expect(sub).toMatchObject({ type: "pending", externalId: "hf-1" });

    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.headers.authorization).toBeUndefined();
    expect(put.headers["x-amz-tagging"]).toBe("retention=temporary");
    const submit = calls.find((c) => c.url.includes("/bytedance/seedance-2.5/image-to-video"))!;
    expect(submit.headers.authorization).toBe("Key kid:ksecret");
    expect(submit.headers["idempotency-key"]).toMatch(/^gen_123-[0-9a-f]{16}$/);
    expect(submit.url).not.toContain("hf_webhook");
    const body = JSON.parse(submit.body!);
    expect(body).toMatchObject({ image_url: "https://cdn.higgsfield.ai/input/a.png", duration: 6, prompt: "waves Avoid: blur." });
    expect(Object.values(body).some((v) => v === null || v === "")).toBe(false);

    expect(await hf.default.poll(req, "hf-1", {}, ctx)).toMatchObject({ type: "pending" });
    statusBody = { status: "completed", video: { url: "https://cdn.higgsfield.ai/out.mp4", content_type: "video/mp4" }, expires_at: "2026-12-05T10:00:00Z" };
    expect(await hf.default.poll(req, "hf-1", {}, ctx)).toMatchObject({ type: "completed", outputs: [{ kind: "video", url: "https://cdn.higgsfield.ai/out.mp4" }] });
    statusBody = { status: "nsfw" };
    expect(await hf.default.poll(req, "hf-1", {}, ctx)).toMatchObject({ type: "failed", retryable: false });
    statusBody = { status: "completed" };
    expect(await hf.default.poll(req, "hf-1", {}, ctx)).toMatchObject({ type: "failed", error: expect.stringContaining("without a media URL") });
  });

  it("gives identical idempotency keys for identical bodies and maps errors", async () => {
    const a = hf.default && (await import("@/server/providers/higgsfield")).higgsfieldIdempotencyKey("gen_1", "x/y", { b: 1, a: 2 });
    const b = (await import("@/server/providers/higgsfield")).higgsfieldIdempotencyKey("gen_1", "x/y", { a: 2, b: 1 });
    const c = (await import("@/server/providers/higgsfield")).higgsfieldIdempotencyKey("gen_1", "x/y", { a: 3, b: 1 });
    expect(a).toBe(b);
    expect(a).not.toBe(c);

    const model = models.getModel("higgsfield-soul")!;
    const req: ProviderRequest = { kind: "text-to-image", model, route: model.routes[0]!, params: { prompt: "portrait" }, prompt: "portrait", inputs: [] };
    mockFetch(() => json({ detail: { code: "account_queue_full", message: "queue full", retry_after_seconds: 30 } }, 429, { "retry-after": "30" }));
    await expect(hf.default.submit(req, ctxFor(CREDS))).rejects.toMatchObject({ retryable: true, status: 429 });
    mockFetch(() => json({ detail: "Invalid credentials" }, 401));
    await expect(hf.default.submit(req, ctxFor(CREDS))).rejects.toMatchObject({ retryable: false, status: 401 });
    mockFetch(() => json({ detail: "Not enough credits" }, 403));
    await expect(hf.default.submit(req, ctxFor(CREDS))).rejects.toMatchObject({ message: expect.stringContaining("balance too low") });
  });

  it("cancels while queued and reports already-started on 400", async () => {
    const model = models.getModel("higgsfield-soul")!;
    const req: ProviderRequest = { kind: "text-to-image", model, route: model.routes[0]!, params: {}, prompt: "x", inputs: [] };
    const calls = mockFetch(() => new Response(null, { status: 202 }));
    await hf.default.cancel!(req, "hf-9", ctxFor(CREDS));
    expect(calls[0]).toMatchObject({ method: "POST", url: "https://api.higgsfield.ai/requests/hf-9/cancel" });
    mockFetch(() => json({ detail: "already started" }, 400));
    await expect(hf.default.cancel!(req, "hf-9", ctxFor(CREDS))).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------
describe("replicate adapter", () => {
  it("parses targets and outputs", () => {
    expect(rep.replicateTarget("google/veo-3.1")).toEqual({ model: "google/veo-3.1" });
    expect(rep.replicateTarget("zsxkib/mmaudio:abc123")).toEqual({ version: "abc123" });
    const req = reqFor("remove-background", "remove-background");
    expect(rep.replicateOutputs("https://replicate.delivery/x/out.png", req)).toEqual([{ kind: "image", url: "https://replicate.delivery/x/out.png" }]);
    const fileOutput = { url: () => new URL("https://replicate.delivery/x/video.mp4") };
    expect(rep.replicateOutputs([fileOutput], reqFor("veo-3.1", "text-to-video"))).toEqual([{ kind: "video", url: "https://replicate.delivery/x/video.mp4" }]);
    expect(rep.interpretPrediction({ status: "processing", output: null, error: null, logs: "10%|█ \n 45%|████", metrics: {} }, req)).toMatchObject({ type: "pending", progress: 0.45 });
    expect(rep.interpretPrediction({ status: "failed", output: null, error: "OOM", logs: "", metrics: {} }, req)).toMatchObject({ type: "failed", retryable: false });
  });

  it("creates predictions with model + webhook and polls them", async () => {
    const calls = mockFetch((c) => {
      if (c.method === "POST" && c.url.includes("/v1/models/google/veo-3.1/predictions")) {
        return json({ id: "p1", status: "starting", urls: { get: "https://api.replicate.com/v1/predictions/p1", cancel: "https://api.replicate.com/v1/predictions/p1/cancel" } }, 201);
      }
      if (c.url.endsWith("/v1/predictions/p1")) return json({ id: "p1", status: "succeeded", output: "https://replicate.delivery/p1/out.mp4", urls: {} });
      return json({ detail: "unexpected" }, 500);
    });
    const req = reqFor("veo-3.1", "text-to-video", "google/veo-3.1");
    const ctx = ctxFor({ apiToken: "r8_test" }, { public: true });
    const sub = await rep.default.submit(req, ctx);
    expect(sub).toMatchObject({ type: "pending", externalId: "p1" });
    const create = calls[0]!;
    expect(create.headers.authorization).toBe("Bearer r8_test");
    const body = JSON.parse(create.body!);
    expect(body.webhook).toBe(ctx.webhookUrl);
    expect(body.webhook_events_filter).toEqual(["completed"]);
    expect(body.input).toMatchObject({ prompt: "a red fox", duration: 4 });
    expect(await rep.default.poll(req, "p1", {}, ctx)).toMatchObject({ type: "completed", outputs: [{ kind: "video" }] });
  });
});

// ---------------------------------------------------------------------------------------
describe("elevenlabs voices", () => {
  it("lists default voices offline and picks by description", async () => {
    const list = await voices.listVoices(null);
    expect(list.length).toBeGreaterThan(20);
    expect(voices.pickVoice("an elderly Irish sailor with a weathered voice", list).name).toBe("Fin");
    expect(voices.pickVoice("young woman, warm and friendly", list).gender).toBe("female");
    expect(voices.pickVoice("deep authoritative male narrator", list).gender).toBe("male");
    const first = voices.pickVoice("british man, middle-aged", list);
    expect(first.accent).toContain("british");
    const second = voices.pickVoice("british man, middle-aged", list, { exclude: [first.id] });
    expect(second.id).not.toBe(first.id);
    expect(voices.pickVoice("anything", []).id).toBeTruthy();
  });
});
