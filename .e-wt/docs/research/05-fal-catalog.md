# 05: fal.ai, our primary aggregator: Queue API and endpoint catalog (state as of 2026-11-28)

> Scope: what engineers need to write the fal provider adapter (`submit / poll / cancel / webhook / upload`)
> and per-model input mappers. Everything below is either verified from code/data files, summarized from
> fal docs via web search (the fal docs hosts are blocked from this sandbox), or inferred. Each non-obvious
> fact is tagged.
>
> **Confidence tags**
> - `[verified: <file>]`: read directly in SDK source, `.d.ts` types or a data file (paths in §1).
> - `[registry]`: from the fal catalog scrape of **2026-11-27** (live OpenAPI schemas and fal's own price strings), file R1 in §1.
> - `[docs-summary]`: fal documentation as summarized by web search. The pages were not fetchable here (`fal.ai` and `docs.fal.ai` return ENOTFOUND in this sandbox).
> - `[inferred]`: my reasoning. Treat as a hypothesis and verify against a live call.

---

## Table of contents
0. [TL;DR and decisions](#0-tldr-and-decisions)
1. [Sources](#1-sources)
2. [Queue REST API (verified)](#2-queue-rest-api)
3. [Webhooks](#3-webhooks)
4. [Files: inputs, uploads, outputs, expiry](#4-files-inputs-uploads-outputs-expiry)
5. [Concurrency, rate limits, retries, timeouts](#5-concurrency-rate-limits-retries-timeouts)
6. [Platform API: pricing, model schemas, usage, balance](#6-platform-api-pricing-model-schemas-usage-balance)
7. [TypeScript reference adapter](#7-typescript-reference-adapter)
8. [Generic task to fal parameter mapping](#8-generic-task-to-fal-parameter-mapping)
9. [Catalog: video generation](#9-catalog-video-generation)
10. [Catalog: continuous-movie building blocks (extend / last frame / insert / live)](#10-continuous-movie-building-blocks)
11. [Catalog: image generation and editing](#11-catalog-image-generation-and-editing)
12. [Catalog: inpaint, relight, background removal, swap, try-on](#12-catalog-inpaint-relight-background-removal-swap-try-on)
13. [Catalog: upscale and interpolation](#13-catalog-upscale-and-interpolation)
14. [Catalog: lipsync and talking avatars](#14-catalog-lipsync-and-talking-avatars)
15. [Catalog: video-to-video edit, motion transfer, camera](#15-catalog-video-to-video-edit-motion-transfer-camera)
16. [Catalog: audio (V2A/SFX, TTS, music, STT)](#16-catalog-audio)
17. [Catalog: LoRA / character training](#17-catalog-lora--character-training)
18. [Utilities and realtime](#18-utilities-and-realtime)
19. [Not on fal, removed or delisted](#19-not-on-fal-removed-or-delisted)
20. [Open questions / to verify with a live key](#20-open-questions)
- [Appendix A: per-endpoint input signatures (auto-generated)](#appendix-a-per-endpoint-input-signatures)

---

## 0. TL;DR and decisions

**API mechanics (all verified in SDK source unless tagged)**

1. **Always use the queue API**: `POST https://queue.fal.run/{endpoint_id}` with header `Authorization: Key $FAL_KEY` and a JSON body equal to the model input. The response carries `request_id`, `status_url`, `response_url` and `cancel_url`. **Persist all four in the job row.** Then poll `GET status_url` (or wait for the webhook), then `GET response_url`. To cancel, send `PUT cancel_url`.
2. **URL gotcha (verified).** Status, result and cancel routes live under the **app base path** (`owner/alias`, or `namespace/owner/alias` for `workflows/` and `comfy/`), **not** the full endpoint path. For example, submitting to `fal-ai/kling-video/v3/pro/image-to-video` gives a status URL of `https://queue.fal.run/fal-ai/kling-video/requests/{id}/status`. fal docs say a URL containing the endpoint sub-path returns **405** `[docs-summary]`. Prefer the URLs returned by submit; the Python SDK does exactly that.
3. **`COMPLETED` does not mean success.** Failed and cancelled requests also end in `COMPLETED`, with `error` and `error_type` set `[verified: fal_client/client.py Completed dataclass]` `[docs-summary]`. Always check those fields, then `GET response_url`. A failed request's result returns an HTTP error body `{detail: …}`.
4. **Webhooks**: append `?fal_webhook=<url-encoded URL>` to the submit URL. fal POSTs `{request_id, gateway_request_id, status: "OK"|"ERROR", payload, error?, payload_error?}`. Verify the ED25519 signature, deduplicate by `request_id`, and **still be ready to `GET response_url`** when `payload` is `null`.
5. **Inputs**: every `*_url` field accepts a public HTTPS URL. Most also accept a `data:` URI (`[verified: @ai-sdk/fal sends data URIs; 458 type docs mention "data URI"]`), but use data URIs only for small files. Upload anything larger with `POST https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3`, which returns `{upload_url, file_url}`, then `PUT` the bytes to `upload_url` and pass `file_url` to the model. URLs must be publicly fetchable, otherwise you get a 422 `file_download_error`.
6. **Outputs**: `File` objects `{url, content_type?, file_name?, file_size?, width?, height?, duration?, fps?…}` hosted on `https://v3.fal.media/...` or `https://v3b.fal.media/...`. The URLs are public. **Download outputs into our own storage immediately.** The default media retention is an account setting and is **not documented** (open question). Set the `x-fal-object-lifecycle-preference` header per request. Queue *result JSON* is only kept for about 1 h (results under 10 KB) or **about 6 minutes (results of 10 KB or more)** unless payload storage is on `[docs-summary]`. Fetch the result as soon as the job completes.
7. **Concurrency**: new accounts start at **2 concurrent running requests**. The limit rises with credit purchases (up to about 40 per the FAQ, more through sales) `[docs-summary]`. Queued requests do not count toward the limit and are never dropped. Our worker must cap in-flight jobs per provider key.
8. **Cost tracking**: fal does **not** return a per-request billed amount `[verified: ComfyUI-fal-API nodes/utils/billing.py docstring]`. Estimate the cost from `GET https://api.fal.ai/v1/models/pricing?endpoint_id=…` (`unit_price`, `unit`) and reconcile through `/v1/models/usage`. Tag requests with `x-fal-tags: user=…,project=…` for attribution `[verified: headers.js]`.

**Catalog decisions (late Nov 2026)**

| Product need | Primary (fal endpoint) | Alternates | Why |
|---|---|---|---|
| Hero T2V / I2V, multi-shot, up to 30 s | `kling/v4/{text,image,reference}-to-video` (Kling 4.0, 2026-10-21) | `bytedance/seedance-2.5/us/*` (up to 30 s, 4K, last frame), `alibaba/wan-3.0(-prime)/*` (up to 30 s) | 3–30 s single call, start + up to 8 middle + end keyframes, multi-shot, elements with bound voices `[registry]` |
| Cinematic with native audio | `fal-ai/veo3.1/*` (std/fast/lite) | `google/gemini-omni-flash/v1.2/*` (Google's newer model, cheaper, has extend/edit/upscale) | Veo is still live on fal `[registry]`, but Google retired the Veo 3.1 *preview* IDs on the Gemini API on 2026-10-22 (third-party tracker). Treat Veo as at-risk and keep Omni as the fallback |
| Cheap drafts / previews | `minimax/h3-max-turbo/*`, `kling/v4/flash/*`, `fal-ai/ltx-2.3/*/fast`, `xai/grok-imagine-video/v1.5/lite/*`, `fal-ai/veo3.1/lite/*`, `blackforestlabs/flux-3/*/draft` | `tbc/mischief-1` ($0.005–0.01/s) | $0.02–0.10/s |
| Start + end frame | `kling/v4/image-to-video` (`start_image_url`, `middle_image_urls`, `end_image_url`), `fal-ai/veo3.1/first-last-frame-to-video` | Kling v3/O3 `end_image_url`, Seedance `end_image_url`, Wan 3.0/2.7 `end_image_url`, MiniMax H3 `end_image_url`, `fal-ai/pixverse/v6/transition`, `blackforestlabs/flux-3/first-last-frame-to-video` & `keyframes-to-video`, Luma Ray 3.2 `keyframes` | see §9 and §8 |
| Continuous movie (keeps going) | Extend endpoints: `minimax/h3-max/extend-video`, `google/gemini-omni-flash/v1.2/extend`, `fal-ai/veo3.1/extend-video`, `blackforestlabs/flux-3/extend-video`, `fal-ai/ltx-2.3/extend-video` | Seedance `return_last_frame` → next I2V; `fal-ai/wan/v2.7/image-to-video` with `video_url` (continue a clip); Seedance 2.5 R2V `task:"extension"` | §10 |
| Character / product consistency | `kling/v4/reference-to-video` (≤7 elements, ≤10 imgs, ≤5 videos, ≤3 voices) | `bytedance/seedance-2.5/us/reference-to-video` (≤30 imgs, ≤10 videos, ≤10 audios), `fal-ai/vidu/q4/reference-to-video` (≤12 imgs + ≤3 voice clips), `alibaba/wan-3.0/reference-to-video`, `minimax/h3/reference-to-video`, `fal-ai/veo3.1/reference-to-video` | §9 |
| Image gen/edit | `fal-ai/nano-banana-pro(/edit)`, `fal-ai/nano-banana-2(/edit)`, `bytedance/seedream/v5.5/*`, `openai/gpt-image-2(.6)`, `blackforestlabs/flux-3/*`, `fal-ai/flux-2-pro/edit` | Ideogram 4.6 (typography), Recraft 4.1 (design/vector), Qwen Image 3, Krea 3, Kling Image V4 (8K) | §11 |
| Lipsync / avatars | `fal-ai/sync-lipsync/v3`, `heygen/avatar-6/*`, `bytedance/omnihuman/v2` | `veed/fabric-1.0`, `fal-ai/kling-video/ai-avatar/v2/pro`, `minimax/h3-max/lip-sync/image-to-video` (audio up to 15 min) | §14 |
| SFX / music / voice | `mirelo-ai/sfx2.0/video-to-audio`, `fal-ai/mmaudio-v2`; `elevenlabs/tts/eleven-v4`; `elevenlabs/music/v2.5`, `fal-ai/minimax-music/v2.6` | `fal-ai/kling-video/video-to-audio`, `sonilo/v1.1/video-to-music`, Lyria 3/3.5 | §16 |
| Upscale | `topaz/upscale/video/precision` & `/generative`, `fal-ai/seedvr/upscale/video`, `openimaginglab/flashvsr-plus` | `lightricks/ltx-2.5/upscale` (to 8K), `google/gemini-omni-flash/v1.2/upscale`, `topaz/upscale/image/*` | §13 |
| Live stream | `vast/eden-live-14b-video` / `-5b-video` (WebRTC session, $0.01 / $0.0035 per s), `decart/lucy-2-6/realtime` | — | §18, experimental |

**Gone or not on fal**: **Sora 2** (OpenAI shut down the Sora 2 API on 2026-09-24; fal endpoints delisted), Higgsfield models (not on fal; Higgsfield has its own API), Runway Aleph/Gen-4 (not on fal), Imagen 4, SkyReels, Reve 2.1, Moonvalley Marey, InfiniteTalk, plain (non-US) Seedance 2.0/2.5 IDs, Seedance 1.5 Pro, several Wan 2.2/VACE apps. Details in §19.

---

## 1. Sources

All downloads are in `/tmp/claude-0/-home-user-johnsonville/78d42db1-87c3-5918-8545-e6929f21071e/scratchpad/research/fal-catalog/`.

| Tag | Source | What it gave us |
|---|---|---|
| C1 | npm `@fal-ai/client@1.11.0` (published 2026-11-14), `npm-falclient/node_modules/@fal-ai/client/src/{queue,request,utils,storage,config,headers,response,retry,backup-domain,auth,client,streaming}.js`, `types/common.d.ts`, `types/endpoints.d.ts` (2.79 MB, **1,434** endpoint input/output types) | Exact queue URLs, headers, retry/backoff, storage upload flow, status types, every endpoint's typed params (string vs number) |
| C2 | npm `@fal-ai/client@1.10.1` (2026-05-04), `npm-falclient-1.10.1/.../types/endpoints.d.ts` (1,207 endpoints) | Schemas for Veo 3.1, Sora 2, Imagen 4, InfiniteTalk (dropped from the 1.11 type map) |
| P1 | PyPI `fal-client==1.0.3`, `pypi-fal-client/x/fal_client/client.py` | `Completed.error/error_type`, submit uses returned URLs, v3 CDN direct upload, retry codes |
| A1 | npm `@ai-sdk/fal@3.0.88`, `npm-aisdkfal/node_modules/@ai-sdk/fal/src/fal-video-model.ts`, `fal-image-model.ts` | Third-party proof that queue plus `data:` URIs work, `"Request is still in progress"` body, error shapes |
| R1 | GitHub `gokayfem/ComfyUI-fal-API` (HEAD commit 2026-11-27 "refresh fal model registry"), `repo-comfyui-fal/src/data/fal_registry.json`: 1,760 endpoints (1,349 live, 411 "deprecated" = absent from the live catalog), with input schemas and **fal's own pricing strings**. Built by `scripts/build_registry.py` from `https://fal.ai/api/models?page=N` and `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=…` | Freshest schemas and prices; delisting signal; models published after the 1.11 types (Seedance 2.5 Flash, Kling 4.0 Flash, Omni 1.2, PixVerse V6 Max, HeyGen Avatar 6, Seedream 5.5, Ideogram 4.6, GPT Image 2.6, MAI-Image-2.7 …) |
| R2 | same repo, `nodes/utils/billing.py` | Platform API billing endpoints; "fal does not publish a per-request billed amount" |
| M1 | npm `fal-ai-mcp-server@2.1.4`, `npm-fal-ai-mcp-server/node_modules/fal-ai-mcp-server/docs.md` (copy of fal Platform API docs) | `/v1/models`, `/v1/models/pricing`, `/v1/models/pricing/estimate`, `/v1/models/usage` |
| D | fal docs via web search: queue `https://fal.ai/docs/documentation/model-apis/inference/queue`, webhooks `https://fal.ai/docs/documentation/model-apis/inference/webhooks`, errors `https://fal.ai/docs/documentation/model-apis/errors`, request errors `https://fal.ai/docs/documentation/model-apis/request-errors`, concurrency `https://fal.ai/docs/documentation/model-apis/concurrency-limits`, media expiration `https://fal.ai/docs/documentation/model-apis/media-expiration`, common params `https://fal.ai/docs/documentation/model-apis/common-parameters`, cancel `https://fal.ai/docs/api-reference/inference-api/queue/cancel`, MCP `https://fal.ai/docs/documentation/model-apis/mcp` | Status codes, error_type list, webhook payload and signature, retention, concurrency |
| N | News: Sora 2 API shutdown on 2026-09-24 (`https://dev.to/mr_manushukla/sora-2-and-the-videos-api-shut-down-on-24-september-2026-the-migration-and-the-real-cost-per-second-bek`, `https://zilliz.com/ai-faq/what-is-the-sora-shutdown-timeline`); Veo 3.1 preview retirement on 2026-10-22 (`https://aiengineerguide.com/tools/model-retirements/veo-3-1-generate-preview/`); Gemini Omni launch on 2026-05-19 (`https://techcrunch.com/2026/05/19/googles-gemini-omni-turns-images-audio-and-text-into-video-and-thats-just-the-start/`); Seedance US hosting (`https://fal.ai/seedance-2.0-us-hosting`) | Lifecycle context |

**When sources disagree:** use R1 (2026-11-27, generated from live OpenAPI) over C1 (2026-11-14) for enums and limits, and C1 for **JSON types** where R1 is silent. Example: Kling V4 has `resolution: "720p"|"1080p"|"4k"` and `hdr` in R1, but only `720p|1080p` in C1. In production, fetch the schema at build or boot time (§6) and validate inputs against it.

---

## 2. Queue REST API

### 2.1 Hosts and authentication `[verified: C1 request.js, config.js, backup-domain.js, README]`

| Purpose | Host | Notes |
|---|---|---|
| Queue (async, use this) | `https://queue.fal.run` | Backup host `https://queue.falrun.com` (same key, path and body). The SDK switches to it **only on DNS or connect failures**, never after an HTTP response. If you fall back, also rewrite the host in the stored `status_url` / `response_url` / `cancel_url` `[docs-summary]` |
| Sync run (blocking) | `https://fal.run/{endpoint_id}` | Backup `https://falrun.com`. The response *is* the output JSON. There are no server-side retries and the request is lost if the connection drops. Do not use it for video |
| REST (storage, tokens) | `https://rest.fal.ai` | `/storage/upload/initiate`, `/storage/upload/initiate-multipart`, `/storage/auth/token`, `/tokens/` (realtime JWT) |
| Platform API | `https://api.fal.ai/v1` | pricing, model search with OpenAPI, usage, billing (§6) |
| CDN (outputs and uploads) | `https://v3.fal.media`, `https://v3b.fal.media` | public file URLs. The legacy `fal.media` CDN is disabled `[verified: P1 comment]` |
| Realtime WebSocket | `wss://fal.run/{app}/realtime` | short-lived token from `POST https://rest.fal.ai/tokens/` with `{allowed_apps:[alias], token_expiration:120}` `[verified: C1 auth.js]` |

- Header: `Authorization: Key <FAL_KEY>`. The key comes from `FAL_KEY`, or `FAL_KEY_ID:FAL_KEY_SECRET` joined by a colon `[verified: C1 config.js credentialsFromEnv]`.
- The SDK only attaches credentials when the target host is `fal.ai`, `*.fal.ai`, `fal.run` or `*.fal.run` over https with no explicit port `[verified: C1 utils.js isValidUrl]`. Copy that guard so a hostile `status_url` cannot exfiltrate the key.
- Other headers the SDK always sends: `Accept: application/json`, `Content-Type: application/json`, and `User-Agent` on the server side.

### 2.2 Submit

```
POST https://queue.fal.run/{endpoint_id}[?fal_webhook=<urlencoded>][&fal_max_queue_length=N]
Authorization: Key $FAL_KEY
Content-Type: application/json
x-fal-queue-priority: normal | low                      (SDK default "normal")
x-fal-request-start-timeout: <seconds, number > 1>      (deadline to START processing; queue wait + retries)
x-fal-runner-hint: <string>                             (optional routing hint)
x-fal-tags: key=value,key2=value2                       (≤10 pairs, key ^[a-z0-9._-]+$ ≤64, value printable ASCII w/o ',' ≤256, ≤1 KB total, key prefix "fal." reserved, values "*" or "(...)" reserved)
x-fal-object-lifecycle-preference: {"expiration_duration_seconds": 86400}   (output media TTL; see §4.4)

{ ...model input JSON exactly as in the endpoint schema... }
```
`[verified: C1 queue.js submit(), headers.js, storage.js buildObjectLifecycleHeaders]`. `fal_max_queue_length` makes submit fail with **429** if the endpoint queue is already longer than N `[docs-summary]`. Other documented headers: `X-Fal-No-Retry: 1|true|yes` turns off fal's automatic server-side retries for that request, and `X-Fal-Store-IO` controls payload storage, value semantics unverified `[docs-summary]`.

**Response** (HTTP 200) `[verified: C1 types/common.d.ts InQueueQueueStatus; P1 submit() reads all four URL fields]`

```json
{
  "status": "IN_QUEUE",
  "request_id": "80e732af-660e-45cd-bd63-580e4f2a94cc",
  "response_url": "https://queue.fal.run/fal-ai/kling-video/requests/80e732af-.../",
  "status_url":   "https://queue.fal.run/fal-ai/kling-video/requests/80e732af-.../status",
  "cancel_url":   "https://queue.fal.run/fal-ai/kling-video/requests/80e732af-.../cancel",
  "queue_position": 0
}
```
(The URL shapes follow the app-base rule in §2.6. The exact trailing slash on `response_url` is unverified, so store the URL verbatim.)

### 2.3 Status

```
GET {status_url}?logs=1          # logs=0|1; SDK default 0
GET {status_url}/stream?logs=1   # Server-Sent Events: each `data:` line is a JSON status object; stream ends after COMPLETED
```
`[verified: C1 queue.js status(), streamStatus(); streaming.js parses text/event-stream with eventsource-parser]`

- HTTP **202** while the request is queued or in progress, **200** once completed `[docs-summary]`. Treat any 2xx as a parseable body.
- Body shapes `[verified: C1 types/common.d.ts; P1 _parse_status]`:

```ts
type FalLog = { message: string; level: "STDERR"|"STDOUT"|"ERROR"|"INFO"|"WARN"|"DEBUG"; source: "USER"; timestamp: string };
type Base = { request_id: string; response_url: string; status_url: string; cancel_url: string };
type FalStatus =
  | (Base & { status: "IN_QUEUE"; queue_position: number })                      // 0-indexed
  | (Base & { status: "IN_PROGRESS"; logs: FalLog[] | null })
  | (Base & { status: "COMPLETED"; logs: FalLog[] | null;
              metrics?: { inference_time: number | null };                      // legacy apps may omit
              error?: string; error_type?: string });                           // present only when it failed/was cancelled
```
- There is **no progress percentage**. Derive progress from elapsed time versus the model's typical latency, or parse logs where a model emits step counts `[inferred]`.
- Only three status values exist. Failures and cancellations appear as `COMPLETED` with `error` / `error_type` `[docs-summary + verified P1]`.

### 2.4 Result

```
GET {response_url}
```
- **200** with the model output JSON (the endpoint's Output schema, e.g. `{video: File, seed?: number}`). The `x-fal-request-id` response header repeats the id `[verified: C1 response.js resultResponseHandler]`.
- If called **before** completion: an error status (400 per the docs index; unconfirmed) with body `{"detail": "Request is still in progress"}` `[verified: A1 fal-video-model.ts handles exactly this string]`.
- If the model **failed**: 4xx/5xx with `{"detail": …}` (§2.8).
- After expiry: **404** `[docs-summary]`.

### 2.5 Cancel

```
PUT {cancel_url}
```
`[verified: C1 queue.js cancel() uses PUT; P1 too]`. Responses `[docs-summary]`:

| HTTP | body `status` | Meaning |
|---|---|---|
| 202 | `CANCELLATION_REQUESTED` | Request removed if still `IN_QUEUE`. If `IN_PROGRESS`, the runner receives a cancel signal **and may still finish** (and bill). |
| 400 | `ALREADY_COMPLETED` | It finished before the cancel arrived. |
| 404 | `NOT_FOUND` | Unknown id. |

The SDK's `subscribe({timeout})` calls cancel on client timeout and ignores cancel errors `[verified: C1 queue.js subscribeToStatus]`. Do the same: mark our job `cancelled` locally regardless of the cancel result, and keep polling once to capture billing-relevant completion.

### 2.6 The URL path gotcha `[verified]`

The SDK builds status, result and cancel URLs from `parseEndpointId(id)` → `{owner, alias, path, namespace}` and uses **only** `[namespace/]owner/alias` `[verified: C1 utils.js parseEndpointId + queue.js]`:

| Submitted endpoint | Base for `/requests/{id}/…` |
|---|---|
| `fal-ai/kling-video/v3/pro/image-to-video` | `fal-ai/kling-video` |
| `kling/v4/image-to-video` | `kling/v4` |
| `bytedance/seedance-2.5/us/image-to-video` | `bytedance/seedance-2.5` |
| `fal-ai/veo3.1/first-last-frame-to-video` | `fal-ai/veo3.1` |
| `google/gemini-omni-flash` | `google/gemini-omni-flash` |
| `workflows/acme/my-flow/run` | `workflows/acme/my-flow` (namespaces: `workflows`, `comfy`) |

Docs: "Path-based URLs are not valid: a URL that contains the endpoint path, for example `fal-ai/flux/schnell/requests/...`, returns 405" `[docs-summary]`. **Rule for us:** store and use the URLs from the submit response. Keep `falAppBase()` (§7) only as a fallback for rows that lack stored URLs.

### 2.7 Other request mechanics

- **Submit body = model input.** Only GET requests put input in the query string (`buildUrl` appends input as query params when `method==="get"`) `[verified: C1 request.js]`.
- **`sync_mode: true`** (an input field on many models) returns media **inline as a data URI** and skips request history `[verified: 300+ type docs]`. Do not use it for video. It bloats the payload, and results over 10 KB are only retained for about 6 minutes.
- **Request id header** on every response: `x-fal-request-id` `[verified: C1 response.js]`.

### 2.8 Errors

**HTTP error body** `[verified: C1 response.js ApiError/ValidationError; P1 _raise_for_status; A1 fal-image-model.ts]`:

```jsonc
// 422 validation / model input errors (FastAPI-style; fal adds type/url/ctx)
{ "detail": [ { "loc": ["body","image_url"], "msg": "Could not download file", "type": "file_download_error",
                "url": "https://docs.fal.ai/errors#file_download_error", "ctx": { }, "input": "https://..." } ] }
// other errors
{ "detail": "Some message" }        // or { "message": "..." } on some gateways
```
- The type is in `detail[i].type`, the body field `error_type`, or the `x-fal-error-type` header `[verified: P1]`.
- A `504` with header `x-fal-request-timeout-type: user` means our `x-fal-request-start-timeout` expired. **Do not retry** it `[verified: C1 response.js isUserTimeout, retry.js]`.
- Documented 422 model error types (all non-retryable) `[docs-summary]`: `content_policy_violation`, `image_too_large` (ctx: `max_width`, `max_height`), `image_too_small`, `image_load_error`, `file_download_error` (URL not publicly reachable), `file_too_large` (ctx: `max_size` bytes).
- Queue or infrastructure `error_type` values (on `COMPLETED` status and in headers) `[docs-summary]`: `request_timeout` (504), `runner_scheduling_failure` (503), `client_cancelled` (499), `bad_request` (400), `runner_disconnected`, `runner_server_error`, `runner_connection_timeout`, `startup_timeout`, `client_disconnected`. Retry the runner and timeout family; do not retry client errors.
- 429 with type `concurrent_requests_limit` plus header `X-Fal-needs-retry: 1` on sync calls over the concurrency limit `[docs-summary]`.
- Platform API (`api.fal.ai/v1`) errors use a different envelope: `{"error":{"type","message","docs_url","request_id"}}` `[verified: M1 docs.md]`.

### 2.9 Retention

| Object | Retention |
|---|---|
| Queue result JSON | 1 h after completion if under 10 KB; **about 6 min if 10 KB or more**; longer if payload storage is enabled (`X-Fal-Store-IO`); then `GET response_url` returns 404 `[docs-summary]` |
| Output media (CDN) | Account media-expiration setting, or per request via `x-fal-object-lifecycle-preference`. **The default is not documented** (§20) `[docs-summary]` |
| Seedance draft | `draft_id` completable within 14 days, or 7 days for US drafts, by the same account `[verified: C1 types Seedance2DraftCompletionInput]` |

---

## 3. Webhooks

**Registering**: add the query param `fal_webhook=<URL-encoded https URL>` to the submit URL `[verified: C1 queue.js; P1 submit(); A1]`.

**Payload** (POST, JSON) `[verified: C1 types/common.d.ts WebHookResponse; docs-summary for gateway_request_id/payload_error]`:

```jsonc
// success
{ "request_id": "123e…", "gateway_request_id": "123e…", "status": "OK", "payload": { "video": { "url": "https://v3.fal.media/files/…/out.mp4", "content_type": "video/mp4" } } }
// model error
{ "request_id": "123e…", "gateway_request_id": "123e…", "status": "ERROR", "error": "Invalid status code: 422", "payload": { "detail": [ { "loc": ["body","prompt"], "msg": "…", "type": "…" } ] } }
// output not JSON-serializable or too large to inline
{ "request_id": "123e…", "gateway_request_id": "123e…", "status": "OK", "payload": null, "payload_error": "Response payload is not JSON serializable. …" }
```

**Verification** `[docs-summary, corroborated by several third-party implementations; confirm with one live delivery]`:
- Headers: `X-Fal-Webhook-Request-Id`, `X-Fal-Webhook-User-Id`, `X-Fal-Webhook-Timestamp` (unix seconds), `X-Fal-Webhook-Signature` (hex).
- Keys: JWKS at `https://rest.fal.ai/.well-known/jwks.json` (one doc page shows `rest.alpha.fal.ai`). Each key's `x` is a base64url ED25519 public key. Cache it for at most 24 h, because keys rotate.
- Signed message: `request_id + "\n" + user_id + "\n" + timestamp + "\n" + hex(sha256(raw_body))`. Verify with Ed25519 against **any** JWKS key. Reject requests when |now − timestamp| > 300 s. Read the **raw** body bytes before parsing JSON.

**Delivery semantics** `[docs-summary]`: retries happen on failure (one secondary source says up to 10 times over about 2 h with a 15 s per-attempt timeout; unverified), so make the handler **idempotent on `request_id`** and return 2xx quickly. Treat the webhook as a *notification*: if `payload` is null, or if we want the canonical result, `GET response_url` promptly (retention in §2.9). Run a slow reconciler that polls any job without a webhook after N minutes.

---

## 4. Files: inputs, uploads, outputs, expiry

### 4.1 Input formats

| Option | Works? | Use when |
|---|---|---|
| Public `https://` URL | Always. The model server downloads it; it must not require auth, otherwise you get 422 `file_download_error` `[docs-summary]` | Our S3/R2 presigned GET URLs with expiry ≥ 2 h (queue wait + retries) `[inferred]` |
| `data:<mime>;base64,…` | Accepted by most endpoints. Many schema descriptions say "publicly accessible or base64 data URI", and `@ai-sdk/fal` sends `image_url`, `image_urls`, `mask_url` as data URIs `[verified: A1 fal-video-model.ts buildRequestBody, fal-image-model.ts]`. **The JS SDK does not convert data URIs**; it only uploads `Blob`/`File` objects `[verified: C1 storage.js transformInput]` | Small images (keep under about 1–5 MB). No official size limit was found (§20) |
| fal storage upload | Always | Anything large, video and audio, and reused references (cache by sha256 like ComfyUI-fal-API `nodes/utils/images.py` does) |

### 4.2 Storage upload API: JS SDK flow (use this) `[verified: C1 storage.js]`

```
POST https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3
Authorization: Key $FAL_KEY
Content-Type: application/json
X-Fal-Object-Lifecycle: {"expiration_duration_seconds": 604800}     (optional; NOTE different header name than for queue)
{ "content_type": "image/png", "file_name": "ref.png" }
→ 200 { "upload_url": "https://…signed…", "file_url": "https://v3.fal.media/files/…/ref.png" }

PUT {upload_url}
Content-Type: image/png
<raw bytes>
→ 2xx. Then use file_url in any *_url input.
```

**Multipart for files over 90 MB** (SDK threshold `MULTIPART_THRESHOLD = 90 MiB`, 10 MiB parts, 3 attempts per part):

```
POST https://rest.fal.ai/storage/upload/initiate-multipart?storage_type=fal-cdn-v3   {content_type, file_name} → {upload_url, file_url}
PUT  {origin}{pathname}/{partNumber}{search}      (partNumber starts at 1) → JSON {etag} or ETag header
POST {origin}{pathname}/complete{search}          {"parts":[{"partNumber":1,"etag":"…"}, …]}
```
Here `origin`, `pathname` and `search` are the components of `upload_url` `[verified: C1 storage.js multipartUpload]`.

**Python SDK flow (alternative)** `[verified: P1 client.py]`: `POST https://rest.fal.ai/storage/auth/token?storage_type=fal-cdn-v3` with body `{}` returns `{token, token_type, base_url, expires_at}`. Then `POST https://v3.fal.media/files/upload` with raw bytes and headers `Authorization: {token_type} {token}`, `Content-Type`, `X-Fal-File-Name`, which returns `{access_url}`. Multipart applies above 100 MB via `{base_url}/files/upload/multipart`. The fallback repository is `POST /storage/upload/initiate?storage_type=gcs`.

### 4.3 Outputs

- Shape: `File = {url, content_type?, file_name?, file_size?, file_data?}`; `Image` adds `width`, `height`; `VideoFile` adds `width`, `height`, `fps`, `duration`, `num_frames` `[verified: C1 endpoints.d.ts File/Image/VideoFile]`. Image models return `images: Image[]` (sometimes `image: Image`); video models return `video: File|VideoFile`, plus optional `seed`, `actual_prompt`/`expanded_prompt`, `draft_id`, `last_frame`, `timings`, `has_nsfw_concepts` `[verified: C1; A1 response schemas]`.
- URLs are public CDN links on `v3.fal.media` / `v3b.fal.media` `[registry thumbnails; P1 CDN_URL]`. Our worker should download each output to our storage (S3/R2) on completion, record sha256, size and probe data (ffprobe), and never serve fal URLs to end users long-term `[inferred]`.

### 4.4 Expiry control `[verified: C1 storage.js; docs-summary]`

- On submit (applies to outputs): header `x-fal-object-lifecycle-preference: {"expiration_duration_seconds": N}`. On upload (initiate): header `X-Fal-Object-Lifecycle: {…}`. The JSON may also carry `initial_acl: {default?: "hide"|"forbid"|"allow", rules?: [{user, decision}]}`.
- SDK presets: `immediate`=60 s, `1h`=3600, `1d`=86400, `7d`=604800, `30d`=2592000, `1y`=31536000. `never` means omit the field. Docs: `null` means no expiration `[docs-summary]`.
- Recommendation: set 1–7 days on outputs, because we copy them anyway, and 7 days on uploads `[inferred]`.

---

## 5. Concurrency, rate limits, retries, timeouts

| Topic | Fact | Tag |
|---|---|---|
| Account concurrency | New accounts: **2** concurrently *running* requests. Rises automatically with credit purchases (FAQ: up to 40; more through sales). `IN_QUEUE` requests don't count and are never dropped. Some high-demand models have extra per-model limits | `[docs-summary]` |
| 429s | Sync over limit: 429 `concurrent_requests_limit` + `X-Fal-needs-retry: 1`. Queue: only if `fal_max_queue_length` is exceeded | `[docs-summary]` |
| Server-side retries | Queue requests are retried by fal up to 10 total attempts on 503/504/connection errors (disable with `X-Fal-No-Retry`). Sync requests are not retried | `[docs-summary]` |
| SDK client retries | Submit: 3 retries on 429/502/503/504, base 1 s, max 60 s, ×2, ±25% jitter. Status: 5 retries incl. 500, max 30 s. Network errors (ECONNRESET, ETIMEDOUT, ENOTFOUND, UND_ERR_*) are retried | `[verified: C1 queue.js QUEUE_RETRY_CONFIG, retry.js]` |
| SDK poll cadence | `subscribe()` polls from 250 ms, ×1.05 per poll, capped at 10 s, ±20% jitter, reset on status change | `[verified: C1 queue.js DEFAULT_POLL_BACKOFF]` |
| Our cadence | Images: start at 1 s and back off to 5 s. Video: start at 5 s and back off to 15 s. With webhooks, reconcile-poll every 60 s after 5 min `[inferred]` |
| Start deadline | `x-fal-request-start-timeout: <sec>` caps queue wait. On expiry you get 504 with `x-fal-request-timeout-type: user`, which is not retryable. It **does not cap inference time** | `[verified: C1 headers.js]` `[docs-summary]` |
| Typical latency | Not published per model. Expect images in about 2–30 s and video in about 30 s–10 min plus queue wait. Measure per endpoint and store p50/p95 `[inferred]` |
| Priority | `x-fal-queue-priority: low` for background or "keep going" episode renders, `normal` for interactive work | `[verified: C1]` |

---

## 6. Platform API: pricing, model schemas, usage, balance

Base `https://api.fal.ai/v1`, header `Authorization: Key $FAL_KEY` `[verified: M1 docs.md; R2 billing.py]`.

| Endpoint | Use |
|---|---|
| `GET /models` (list), `GET /models?endpoint_id=a&endpoint_id=b` (find), `GET /models?q=…&category=text-to-video&status=active` (search), `&expand=openapi-3.0` (inline OpenAPI), `limit`, `cursor` | Build-time or boot-time schema sync. Generate zod validators per endpoint. Auth optional (a key raises rate limits) `[verified: M1]` |
| `GET /models/pricing?endpoint_id=…` (1–50 ids) → `{prices:[{endpoint_id, unit_price, unit, currency}], next_cursor, has_more}` | Cost estimates in the UI and the credit system. Auth required; reflects account-specific pricing `[verified: M1]` |
| `POST /models/pricing/estimate` with `{estimate_type:"unit_price", endpoints:{"<id>":{unit_quantity:N}}}` or `{estimate_type:"historical_api_price", endpoints:{"<id>":{call_quantity:N}}}` | Budget pre-check `[verified: M1]` |
| `GET /models/usage?expand=summary` | Billed cost per endpoint, for reconciliation `[verified: R2]` |
| `GET /models/requests/by-endpoint` | Per-request records (id, endpoint; **no billed amount**) `[verified: R2]` |
| `GET /account/billing?expand=credits` | Credit balance, for spend guard and alerting `[verified: R2]` |

There is also an unauthenticated per-endpoint OpenAPI document: `GET https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=<id>` `[verified: R1 scripts/build_registry.py SCHEMA_URL]`.

**Hosted MCP server** (could be useful for the Director agent) `[docs-summary]`: `https://mcp.fal.ai/mcp-relay` (OAuth). An older variant is `https://mcp.fal.ai/mcp` with `Authorization: Bearer <FAL_KEY>`. It lets an agent search, run and chain fal models. Community servers: `raveenb/fal-mcp-server` (cloned to `repo-fal-mcp-raveenb/`) and the npm package `fal-ai-mcp-server`.

---

## 7. TypeScript reference adapter

No SDK is needed. The code mirrors what the SDK does and is safe to run inside our worker. Node ≥ 20.

```ts
// src/providers/fal/queue.ts
const QUEUE = "https://queue.fal.run";
const REST = "https://rest.fal.ai";
const key = () => process.env.FAL_KEY!;
const auth = () => ({ Authorization: `Key ${key()}`, Accept: "application/json" });

export type FalFile = { url: string; content_type?: string; file_name?: string; file_size?: number;
  width?: number; height?: number; duration?: number; fps?: number; num_frames?: number };
export type FalSubmit = { request_id: string; status_url: string; response_url: string; cancel_url: string; queue_position?: number };
type Base = Omit<FalSubmit, "queue_position">;
export type FalStatus =
  | (Base & { status: "IN_QUEUE"; queue_position: number })
  | (Base & { status: "IN_PROGRESS"; logs: { message: string; level: string; timestamp: string }[] | null })
  | (Base & { status: "COMPLETED"; logs: unknown[] | null; metrics?: { inference_time: number | null }; error?: string; error_type?: string });

/** Base path for /requests/{id}/... routes. Fallback only: prefer the URLs returned by submit. */
export function falAppBase(endpointId: string): string {
  const p = endpointId.split("/");
  return ["workflows", "comfy"].includes(p[0]) ? `${p[0]}/${p[1]}/${p[2]}` : `${p[0]}/${p[1]}`;
}

/** Never send our key to a non-fal host (mirrors the SDK's isValidUrl). */
function assertFalUrl(u: string) {
  const h = new URL(u);
  const ok = h.protocol === "https:" && h.port === "" &&
    [/^fal\.ai$/, /\.fal\.ai$/, /^fal\.run$/, /\.fal\.run$/, /^queue\.falrun\.com$/].some((r) => r.test(h.hostname));
  if (!ok) throw new Error(`refusing to send credentials to ${h.hostname}`);
}

export class FalError extends Error {
  constructor(msg: string, public status: number, public errorType?: string, public detail?: unknown,
              public requestId?: string, public userTimeout = false) { super(msg); }
  get retryable() { return !this.userTimeout && [429, 500, 502, 503, 504].includes(this.status); }
}
async function falError(res: Response): Promise<FalError> {
  const ct = res.headers.get("content-type") ?? "";
  const body: any = ct.includes("json") ? await res.json().catch(() => undefined) : await res.text().catch(() => "");
  const detail = body && typeof body === "object" ? body.detail ?? body.error ?? body : body;
  const errorType = body?.error_type ?? res.headers.get("x-fal-error-type") ?? (Array.isArray(detail) ? detail[0]?.type : undefined);
  const msg = Array.isArray(detail) ? detail.map((d: any) => `${(d.loc ?? []).join(".")}: ${d.msg}`).join("; ")
    : typeof detail === "string" ? detail : body?.message ?? `HTTP ${res.status}`;
  return new FalError(msg, res.status, errorType, detail, res.headers.get("x-fal-request-id") ?? undefined,
    res.status === 504 && res.headers.get("x-fal-request-timeout-type") === "user");
}

export async function falSubmit(endpointId: string, input: Record<string, unknown>, o: {
  webhookUrl?: string; priority?: "normal" | "low"; startTimeoutSec?: number;
  tags?: Record<string, string>; outputTtlSec?: number; signal?: AbortSignal } = {}): Promise<FalSubmit> {
  const url = new URL(`${QUEUE}/${endpointId}`);
  if (o.webhookUrl) url.searchParams.set("fal_webhook", o.webhookUrl);
  const headers: Record<string, string> = { ...auth(), "Content-Type": "application/json", "x-fal-queue-priority": o.priority ?? "normal" };
  if (o.startTimeoutSec) headers["x-fal-request-start-timeout"] = String(o.startTimeoutSec);
  if (o.tags) headers["x-fal-tags"] = Object.entries(o.tags).map(([k, v]) => `${k.toLowerCase()}=${v}`).join(",");
  if (o.outputTtlSec) headers["x-fal-object-lifecycle-preference"] = JSON.stringify({ expiration_duration_seconds: o.outputTtlSec });
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(input), signal: o.signal });
  if (!res.ok) throw await falError(res);
  return (await res.json()) as FalSubmit;                 // persist all four URLs + request_id
}

export async function falStatus(statusUrl: string, logs = true): Promise<FalStatus> {
  assertFalUrl(statusUrl);
  const u = new URL(statusUrl); u.searchParams.set("logs", logs ? "1" : "0");
  const res = await fetch(u, { headers: auth() });          // 202 while queued/running, 200 when completed
  if (!res.ok) throw await falError(res);
  return (await res.json()) as FalStatus;
}

export async function falResult<T>(responseUrl: string): Promise<T> {
  assertFalUrl(responseUrl);
  const res = await fetch(responseUrl, { headers: auth() });
  if (!res.ok) throw await falError(res);                  // failed model → {detail}; expired → 404
  return (await res.json()) as T;
}

export async function falCancel(cancelUrl: string): Promise<string> {
  assertFalUrl(cancelUrl);
  const res = await fetch(cancelUrl, { method: "PUT", headers: auth() });
  const b: any = await res.json().catch(() => ({}));
  return b.status ?? String(res.status);                   // CANCELLATION_REQUESTED | ALREADY_COMPLETED | NOT_FOUND
}

/** One worker tick. Store submit URLs on the job row. */
export async function falPoll<T>(job: { status_url: string; response_url: string }) {
  const s = await falStatus(job.status_url);
  if (s.status === "IN_QUEUE") return { state: "queued" as const, queuePosition: s.queue_position };
  if (s.status === "IN_PROGRESS") return { state: "running" as const, logs: s.logs ?? [] };
  if (s.error) return { state: "failed" as const, error: s.error, errorType: s.error_type };
  return { state: "succeeded" as const, output: await falResult<T>(job.response_url), inferenceSec: s.metrics?.inference_time ?? null };
}

export async function falUpload(blob: Blob, fileName: string, ttlSec = 7 * 86400): Promise<string> {
  const contentType = blob.type || "application/octet-stream";
  const init = await fetch(`${REST}/storage/upload/initiate?storage_type=fal-cdn-v3`, {
    method: "POST",
    headers: { ...auth(), "Content-Type": "application/json", "X-Fal-Object-Lifecycle": JSON.stringify({ expiration_duration_seconds: ttlSec }) },
    body: JSON.stringify({ content_type: contentType, file_name: fileName }) });
  if (!init.ok) throw await falError(init);
  const { upload_url, file_url } = (await init.json()) as { upload_url: string; file_url: string };
  const put = await fetch(upload_url, { method: "PUT", headers: { "Content-Type": contentType }, body: blob });
  if (!put.ok) throw await falError(put);
  return file_url;                                          // use > 90 MB multipart flow (§4.2) for big files
}
```

```ts
// src/providers/fal/webhook.ts  (Next.js route: read raw body via `await req.arrayBuffer()`)
import { createHash, createPublicKey, verify } from "node:crypto";
let jwks: { at: number; keys: { x: string }[] } | undefined;
async function keys() {
  if (jwks && Date.now() - jwks.at < 12 * 3600_000) return jwks.keys;
  const r = await fetch("https://rest.fal.ai/.well-known/jwks.json");
  jwks = { at: Date.now(), keys: ((await r.json()) as any).keys };
  return jwks.keys;
}
export async function verifyFalWebhook(h: Headers, raw: Buffer): Promise<boolean> {
  const id = h.get("x-fal-webhook-request-id"), uid = h.get("x-fal-webhook-user-id");
  const ts = h.get("x-fal-webhook-timestamp"), sig = h.get("x-fal-webhook-signature");
  if (!id || !uid || !ts || !sig || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const msg = Buffer.from([id, uid, ts, createHash("sha256").update(raw).digest("hex")].join("\n"), "utf8");
  for (const k of await keys()) {
    const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: k.x }, format: "jwk" });
    if (verify(null, msg, pub, Buffer.from(sig, "hex"))) return true;
  }
  return false;
}
// handler: if (!verified) 401; upsert by request_id (idempotent); if body.status==="OK" && body.payload → finalize,
// else if payload null → enqueue falResult(response_url); if "ERROR" → fail job with body.error + body.payload.detail.
```

---

## 8. Generic task to fal parameter mapping

Our generic task fields: `prompt, negativePrompt, imageRefs[], startFrame, endFrame, durationSec, aspectRatio, resolution, audio, seed, cameraMotion`.

**Types matter.** Some families take **string** enums (`"5"`), Veo takes `"8s"`, others take integers. Sending the wrong JSON type gives a 422. Everything below is from C1 types and R1 schemas.

| Family (endpoint prefix) | start frame | end frame / keyframes | duration (JSON type, allowed) | aspect ratio | resolution | audio | seed | negative | camera / extras |
|---|---|---|---|---|---|---|---|---|---|
| Kling 4.0 `kling/v4/*` | `start_image_url` | `end_image_url`, `middle_image_urls[]` (≤8, ordered) | **int** 3–30 (flash 3–20) | T2V/R2V: `16:9\|9:16\|1:1\|4:3\|3:4\|21:9` (+`auto` R2V); I2V follows image | `720p\|1080p\|4k` + `hdr:bool` (flash: 720p only) | not exposed (unknown) | — | — | `multi_prompt:[{prompt,duration}]` (sum = total); `elements[{frontal_image_url,reference_image_urls[1-3],video_url,voice_id}]` as `@Element1`; `@Image1`, `@Video1`, `@Voice1` |
| Kling 3.0 `fal-ai/kling-video/v3/{standard,pro,4k}/*` | `start_image_url` | `end_image_url` | **string** `"3"`…`"15"` | T2V `16:9\|9:16\|1:1` | fixed by tier | `generate_audio` (default **true**); `voice_ids` via create-voice | — | `negative_prompt` | `multi_prompt`, `shot_type: customize\|intelligent`, `elements`, `cfg_scale` 0–1 |
| Kling 3.0 Turbo `…/v3/turbo/{standard,pro}/*` | **`image_url`** | — | string `"3"`…`"15"` | — | — | — | — | — | `multi_prompt` (1–6 shots, ≤15 s total) |
| Kling O3 `fal-ai/kling-video/o3/*` | `image_url` (I2V), `start_image_url` (R2V) | `end_image_url` | string `"3"`…`"15"` | `16:9\|9:16\|1:1` | tier | `generate_audio` (default false per R1) | — | — | R2V: `elements`, `image_urls` (≤4 total with video) |
| Kling O1 `…/o1/*` | `start_image_url` | `end_image_url` | string `"3"`…`"10"` | R2V only | — | — | — | — | refs as `@Image1` |
| Kling 2.6 Pro | `start_image_url` | `end_image_url` | string `"5"\|"10"` | T2V 3 ratios | — | `generate_audio` (true) | — | ✓ | `voice_ids` (`<<<voice_1>>>`) |
| Kling 2.5 Turbo | `image_url` | **`tail_image_url`** | string `"5"\|"10"` | T2V 3 ratios | — | — | — | ✓ | `cfg_scale` |
| Veo 3.1 `fal-ai/veo3.1[/fast\|/lite]` | `image_url` (I2V) / **`first_frame_url`** (FLF) | **`last_frame_url`** (FLF endpoint only) | **string** `"4s"\|"6s"\|"8s"` (R2V `"8s"` only; extend `"7s"`) | `16:9\|9:16` (+`auto` I2V/FLF) | `720p\|1080p\|4k` (lite: no 4k) | `generate_audio` (true) | `seed` | ✓ | `auto_fix`, `safety_tolerance "1"…"6"`; R2V `image_urls[]` |
| Gemini Omni Flash 1.2 `google/gemini-omni-flash/v1.2/*` | `image_url` | `end_image_url` | **int** 3–15 (extend 3–10) | `16:9\|9:16` | `360p\|720p\|1080p\|4k` | always on | — | — | R2V `image_urls[]`, `reference_video_urls[]` |
| Seedance 2.5 `bytedance/seedance-2.5/{us,flash}/*` | `image_url` | `end_image_url` | **string** `"auto"\|"4"`…`"30"` | T2V/R2V 7 ratios + `auto`; I2V `auto` only | `480p\|720p\|1080p\|4k` (flash 480p/720p) | `generate_audio` (true; **same price**) | R2V only | — | `return_last_frame`, `draft` → `draft_id`, `codec`, `bitrate_mode`, R2V `task: auto\|reference\|editing\|extension`, `image_urls≤30`, `video_urls≤10`, `audio_urls≤10` |
| Seedance 2.0 `bytedance/seedance-2.0/{us,fast,mini}/*` | `image_url` | `end_image_url` | string `"auto"\|"4"`…`"15"` | 7 ratios + auto | us: up to 4k; fast/mini: 480p/720p | ✓ | — | — | `return_last_frame`, R2V refs |
| MiniMax H3 `minimax/h3/*` | `image_url` (optional) | `end_image_url` (may be alone) | **number** (R1: 5–15) | T2V `21:9…9:16`; R2V `adaptive` | **uppercase** `480P\|768P\|2K\|4K` (2K/4K upscale a 768P base) | `target_audio_url` (pin a soundtrack) | `seed` | — | `prompt_expansion_mode: disabled\|fast\|balanced\|quality`; R2V `reference_{image,video,audio}_urls` (≤12 files) |
| MiniMax H3 Max / Turbo | same | same | **number** 0.92–15 | same | `480P\|768P\|1080P` | `target_audio_url` | `seed` | — | camera-controls endpoint: `free_camera_preset` / `camera_trajectory` |
| Hailuo 2.3 / 02 `fal-ai/minimax/hailuo-*` | `image_url` | 02 Pro: `end_image_url` | std: string `"6"\|"10"` | — | fixed by tier | — | — | — | `prompt_optimizer` |
| Wan 3.0 `alibaba/wan-3.0(-prime)/*` | **`start_image_url`** | `end_image_url` | **int** 2–30 (`null` = smart) | `adaptive\|16:9\|4:3\|1:1\|3:4\|9:16` | `480p\|720p\|1080p` | `audio:bool` | `seed` | — | `enable_prompt_expansion` (+20–60 s), `enable_thinking`, R2V refs (≤10 img, ≤5 video, ≤5 audio) |
| Wan 2.7 `fal-ai/wan/v2.7/*` | `image_url` **or** `video_url` (continue a 2–10 s clip) | `end_image_url` | **int** 2–15 | — | `720p\|1080p` | `audio_url` (driving audio 2–30 s) | `seed` | ✓ | `enable_prompt_expansion` |
| Wan 2.6 `wan/v2.6/*` | `image_url` | — | string `"5"\|"10"\|"15"` | T2V 5 ratios | `720p\|1080p` | `audio_url` (BGM) | `seed` | ✓ | `multi_shots`, prompt `[0-3s]` shot syntax |
| LTX 2.3 `fal-ai/ltx-2.3/*` | `image_url` | `end_image_url` | **int** 6\|8\|10 (fast: up to 20, 12–20 only at 25 fps/1080p) | `auto\|16:9\|9:16` | `1080p\|1440p\|2160p` | `generate_audio` | — | — | `fps 24\|25\|48\|50` |
| LTX 2.5 `lightricks/ltx-2.5/*` | `image_url` | `end_image_url` | int 6\|8\|10 or `"auto"` (fast up to 20) | `auto\|16:9\|9:16` | pro `720p\|1080p`; fast to `2160p` | `generate_audio` | — | — | **`camera_motion`**: `dolly_in\|dolly_out\|dolly_left\|dolly_right\|jib_up\|jib_down\|static\|focus_shift` |
| PixVerse V6 / V6 Max / C1 | `image_url` (transition: `first_image_url`) | transition: `end_image_url` | **int** 1–15 | T2V up to 8 ratios | `360p\|540p\|720p\|1080p` | `generate_audio_switch` | `seed` | ✓ (v6) | `style`, `thinking_type`, `generate_multi_clip_switch`; C1 R2V `image_references[{image_url,ref_name,type}]` |
| Luma Ray 3.2 `luma/agent/ray/v3.2/*` | `image_url` | `end_image_url`, `keyframes[]` + `keyframe_indexes[]` (≤64) | string `"5s"\|"10s"` (I2V priced 5 s) | 6 ratios | `540p\|720p\|1080p` | — | — | — | `loop`, `hdr`, `exr_export` |
| Vidu Q4 / Q3 `fal-ai/vidu/q{4,3}/*` | `image_url` | Q3: `end_image_url` | int Q4 3–16, Q3 1–16 | T2V/R2V 5 ratios | Q4 `540p…4K`; Q3 `360p…1080p` | Q3 `audio`; Q4 R2V `audio` | `seed` | — | Q4 R2V `reference_image_urls≤12`, `reference_audio_urls≤3`; Q2 `movement_amplitude` |
| FLUX 3 video `blackforestlabs/flux-3/*` | `image_url` / `start_image_url` (FLF) | `end_image_url` (FLF), `keyframes[{frame_index,image_url}]` ≤10 (24 fps index) | `"auto"` or **int** 5–20 | `auto\|21:9\|2:1\|16:9\|4:3\|1:1\|3:4\|9:16` | `720p…2160p` | `generate_audio` | Max only | — | `safety_tolerance`; `*/draft` (720p, $0.06/s) → `draft-enhance` |
| Grok Imagine 1.5 `xai/grok-imagine-video/v1.5/*` | `image_url` | `end_image_url`, `keyframes` | int 1–15 | T2V 7 ratios | `480p\|720p\|1080p` | `generate_audio` | — | — | R2V `reference_image_urls≤7` |
| FramePack `fal-ai/framepack[/f1\|/flf2v]` | `image_url` | `end_image_url` (flf2v) | `num_frames` 30–900 | `16:9\|9:16` | `480p\|720p` | — | `seed` | ✓ | open-weights long-form I2V |

**Camera motion**: only LTX 2.5 (`camera_motion`), LTX 2.3-22B (`camera_lora` + `camera_lora_scale`), PixVerse v4/v4.5 (`camera_movement`, 20 presets), MiniMax `h3-max/camera-controls` (13 presets or a trajectory), Vidu Q2 (`movement_amplitude`) and Seedance 1.x (`camera_fixed`) expose parameters `[registry]`. For everything else, put camera language in the prompt ("slow dolly-in, 35 mm, handheld") `[inferred]`.

**Mapper sketch:**

```ts
type VTask = { prompt: string; negativePrompt?: string; startFrame?: string; endFrame?: string; refImages?: string[];
  durationSec: number; aspectRatio?: string; resolution?: "480p"|"720p"|"1080p"|"4k"; audio?: boolean; seed?: number };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));
const snap = (v: number, opts: number[]) => opts.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));

export function mapKlingV4(t: VTask) {
  const base = { prompt: t.prompt, duration: clamp(t.durationSec, 3, 30),
                 resolution: t.resolution === "4k" ? "4k" : t.resolution === "720p" ? "720p" : "1080p" };
  return t.startFrame
    ? { endpoint: "kling/v4/image-to-video", input: { ...base, start_image_url: t.startFrame, ...(t.endFrame && { end_image_url: t.endFrame }) } }
    : { endpoint: "kling/v4/text-to-video", input: { ...base, aspect_ratio: t.aspectRatio ?? "16:9" } };
}
export function mapVeo31(t: VTask, tier: "" | "/fast" | "/lite" = "/fast") {
  const common = { prompt: t.prompt, duration: `${snap(t.durationSec, [4, 6, 8])}s`, generate_audio: t.audio ?? true,
                   resolution: t.resolution === "4k" && tier !== "/lite" ? "4k" : t.resolution === "1080p" ? "1080p" : "720p",
                   ...(t.seed != null && { seed: t.seed }), ...(t.negativePrompt && { negative_prompt: t.negativePrompt }) };
  if (t.startFrame && t.endFrame) return { endpoint: `fal-ai/veo3.1${tier}/first-last-frame-to-video`, input: { ...common, first_frame_url: t.startFrame, last_frame_url: t.endFrame, aspect_ratio: "auto" } };
  if (t.startFrame) return { endpoint: `fal-ai/veo3.1${tier}/image-to-video`, input: { ...common, image_url: t.startFrame, aspect_ratio: "auto" } };
  return { endpoint: `fal-ai/veo3.1${tier}`, input: { ...common, aspect_ratio: t.aspectRatio === "9:16" ? "9:16" : "16:9" } };
}
export function mapKlingV3(t: VTask, tier: "standard" | "pro" | "4k" = "pro") {
  const input: Record<string, unknown> = { prompt: t.prompt, duration: String(clamp(t.durationSec, 3, 15)), generate_audio: t.audio ?? true,
    ...(t.negativePrompt && { negative_prompt: t.negativePrompt }) };
  if (t.startFrame) Object.assign(input, { start_image_url: t.startFrame, ...(t.endFrame && { end_image_url: t.endFrame }) });
  else input.aspect_ratio = ["16:9", "9:16", "1:1"].includes(t.aspectRatio ?? "") ? t.aspectRatio : "16:9";
  return { endpoint: `fal-ai/kling-video/v3/${tier}/${t.startFrame ? "image" : "text"}-to-video`, input };
}
```

---

## 9. Catalog: video generation

Prices are USD from fal's own price strings `[registry]` unless tagged. "Audio" means native audio generation. Promotions expire: MiniMax H3 Max until 2026-11-15, Vidu Q4 until 2026-11-30, FLUX 3 Max until 2026-12-07. Fetch live prices via §6. † = live in the registry but **not** in the client 1.11 type map (the endpoint is newer, or was removed from the types).

### 9.1 Kling (Kuaishou)

| Endpoint(s) | Modes / key inputs | Duration · res · AR | Price |
|---|---|---|---|
| `kling/v4/text-to-video`, `kling/v4/image-to-video` | Kling 4.0 (2026-10-21). I2V: `start_image_url*`, `middle_image_urls` (≤8), `end_image_url`; `multi_prompt` | int 3–30 · 720p/1080p/4k + `hdr` · T2V 6 ratios | $0.157/s 720p, $0.235/s 1080p, $0.549/s 4K; HDR +$0.047/s (1080p) / +$0.078/s (4K) |
| `kling/v4/reference-to-video` | elements ≤7 (≤3 with `voice_id`, ≤3 video elements), `image_urls` ≤10, `video_urls` ≤5 (≤30 s combined), `voice_ids` ≤3, optional start/middle/end frames, `keep_audio` | 3–30 · same · `auto` + 6 ratios | no video refs: same as I2V. With video refs: $0.094 / $0.141 / $0.329 per *billable* s (input + output, min 2× output) |
| `kling/v4/video-to-video/edit` | edit a 3–30 s source (≤300 MB, 700–4553 px, AR 0.4–2.5) via `@Video1`; refs, elements, voices | out 3–30 (default = source) | $0.094 / $0.141 / $0.329 per billable s |
| `kling/v4/flash/{text,image,reference}-to-video` †, `kling/v4/flash/video-to-video` † | Kling 4.0 Flash (2026-11-04) | int 3–20 · 720p only | $0.094/s; with video refs and V2V $0.063/s (output + max(input, output)) |
| `fal-ai/kling-video/v3/{standard,pro}/{text,image}-to-video` | `multi_prompt` + `shot_type`, `elements` (I2V, `@Element1`), `end_image_url`, `negative_prompt`, `cfg_scale`, `generate_audio` (true), voice control | string "3"–"15" · T2V 16:9/9:16/1:1 | std $0.084/s (audio off), $0.126 (on), $0.154 (voice); pro $0.112 / $0.168 / $0.196 |
| `fal-ai/kling-video/v3/4k/{text,image}-to-video` | same schema as v3 | 4K | $0.42/s |
| `fal-ai/kling-video/v3/turbo/{standard,pro}/{text,image}-to-video` | `image_url`, `prompt` or `multi_prompt` (1–6 shots) | "3"–"15" | std $0.112/s, pro $0.14/s |
| `fal-ai/kling-video/o3/{standard,pro,4k}/{text,image,reference}-to-video` | "Omni 3": I2V `image_url` + `end_image_url`; R2V `elements` + `image_urls` (`@Image1`), multi-shot | "3"–"15" | std $0.084/$0.112 (audio off/on); pro $0.112/$0.14; 4K $0.42 |
| `fal-ai/kling-video/o1/{image-to-video,reference-to-video}` (+`standard/…`) | `start_image_url`, `end_image_url` (`@Image1`/`@Image2`) | "3"–"10" | ≈$0.112/s `[docs-summary]` |
| `fal-ai/kling-video/v2.6/pro/{text,image}-to-video` | `start_image_url`, `end_image_url`, `voice_ids` | "5"/"10" | $0.07/s (no audio), $0.14/s (audio), $0.168/s (voice) |
| `fal-ai/kling-video/v2.5-turbo/pro/{text,image}-to-video`, `…/standard/image-to-video` | `image_url`, `tail_image_url` (end frame) | "5"/"10" | pro $0.35 per 5 s + $0.07/s; std $0.21 + $0.042/s |
| `fal-ai/kling-video/create-voice` | `voice_url` (5–30 s clean speech) → `voice_id` for v2.6/v3/v4 | — | (not listed) |

### 9.2 Google: Veo 3.1 and Gemini Omni Flash

| Endpoint(s) | Key inputs | Duration · res · AR | Price |
|---|---|---|---|
| `fal-ai/veo3.1` †, `/image-to-video` †, `/first-last-frame-to-video` † (`first_frame_url`, `last_frame_url`), `/reference-to-video` † (`image_urls[]`), `/extend-video` † (`video_url`, 720p/1080p 16:9 or 9:16 source) | `generate_audio`, `seed`, `negative_prompt`, `auto_fix`, `safety_tolerance` | "4s"/"6s"/"8s" (R2V "8s"; extend "7s") · 720p/1080p/4k (extend 720p) · 16:9/9:16 (+auto) | $0.20/s no audio, $0.40/s audio (720p/1080p); 4K $0.40 / $0.60 |
| `fal-ai/veo3.1/fast` † + `/image-to-video`, `/first-last-frame-to-video`, `/extend-video`, `/reference-to-video` (2026-05-11) | same | same | $0.10 / $0.15 per s; 4K $0.30 / $0.35 |
| `fal-ai/veo3.1/lite` † + `/image-to-video`, `/first-last-frame-to-video` | same, no 4K | 720p/1080p | 720p $0.03 / $0.05; 1080p $0.05 / $0.08 per s |
| `google/gemini-omni-flash/v1.2/{text-to-video,image-to-video,reference-to-video,edit,extend,upscale}` † (2026-11-05) | I2V `image_url` + `end_image_url`; R2V `image_urls`, `reference_video_urls`; edit `video_url` (≤15 s); extend `video_url` + duration 3–10; upscale `resolution` | int 3–15 (default 8) · 360p/720p/1080p/4k · 16:9/9:16 | $0.0273/s 360p, $0.0819 720p, $0.1229 1080p, $0.2457 4K (audio included) + input tokens $1.50/M. Upscale ≈$0.041/s (one step), $0.0819 (360→1080), $0.1638 (→4K) |
| `google/gemini-omni-flash/v1.1/{text-to-video,image-to-video,reference-to-video,edit}` (2026-08-27) | as above; R2V ref videos ≤10 s each (≤3) | same | $0.03 / $0.10 / $0.15 / $0.30 per s |
| `google/gemini-omni-flash` (+`/image-to-video`, `/reference-to-video`, `/edit`) (2026-06-30) | original token-billed variant | duration default 8 · 16:9/9:16 | $21.875/M output tokens (≈$0.125/s at 720p) |

Veo lifecycle: live in the fal catalog on 2026-11-27 `[registry]`. Google retired the Gemini-API **preview** IDs `veo-3.1-generate-preview` and `veo-3.1-lite-generate-preview` on 2026-10-22, naming `gemini-omni-1.1-flash` as the replacement (third-party tracker citing Google's deprecations page). fal's client 1.11 types dropped Veo. **Use Veo behind a feature flag with automatic fallback to Omni 1.2** `[inferred]`.

### 9.3 ByteDance Seedance

| Endpoint(s) | Key inputs | Duration · res · AR | Price |
|---|---|---|---|
| `bytedance/seedance-2.5/us/{text,image,reference}-to-video` (2026-09-19) | `generate_audio` (true, same price), `draft` (480p preview → `draft_id`), `return_last_frame` † (out: `last_frame`), `codec`, `bitrate_mode`, `output_format mp4\|mov`; R2V `task: auto\|reference\|editing\|extension`, `image_urls` ≤30, `video_urls` ≤10 (1.8–30.2 s each, ≤200 MB), `audio_urls` ≤10, `seed` | string "auto"/"4"–"30" · 480p/720p/1080p/4k · I2V auto | ≈$0.2205/s 480p, $0.473/s 720p, $1.164/s 1080p, $1.84/s 4K. Token formula: `H·W·(in_dur+out_dur)·24/1024` at $0.0214/1k tokens (480/720p), $0.0234 (1080p), $0.0094 (4K) |
| `bytedance/seedance-2.5/us/draft/complete` | `draft_id`, `codec` → 1080p (4k per R1) | — | ≈$1.164/s 1080p, $1.84/s 4K |
| `bytedance/seedance-2.5/flash/{text,image,reference}-to-video` † (2026-11-15) | as 2.5 US; `return_last_frame` | "auto"/"4"–"30"? · 480p/720p | ≈$0.1345/s 480p, $0.3024/s 720p ($0.014/1k tokens); video refs ×0.614 |
| `bytedance/seedance-2.0/us/{text,image,reference}-to-video` (2026-09-15) | `return_last_frame`; R2V refs (≤9 img, ≤3 video, ≤3 audio, ≤15 s) | "auto"/"4"–"15" · 480p–4k | $0.1406/s 480p, $0.3024 720p, $0.7484 1080p, $1.5552 4K |
| `bytedance/seedance-2.0/fast/*`, `bytedance/seedance-2.0/mini/*` | same family; `return_last_frame` | 480p/720p | fast $0.2419/s @720p; mini $0.0721/s 480p, $0.1547/s 720p |
| `fal-ai/bytedance/seedance/v1/pro/fast/{text,image}-to-video` | legacy | — | ≈$0.243 per 5 s @1080p ($1.00/M tokens) |

US variants run on fal's US-hosted infrastructure (fal says 2.0 US is for US companies; 2.5 US is open to companies worldwide that need US hosting) `[docs-summary: fal.ai/seedance-2.0-us-hosting]`. The plain (non-US) `bytedance/seedance-2.0/*` and `bytedance/seedance-2.5/*` IDs and `fal-ai/bytedance/seedance/v1.5/pro/*` are **delisted** `[registry]`.

### 9.4 MiniMax (Hailuo / H3)

| Endpoint(s) | Key inputs | Duration · res | Price |
|---|---|---|---|
| `minimax/h3/{text,image,reference}-to-video` (2026-07-31) | `image_url` and/or `end_image_url` (end-only keyframing allowed), `target_audio_url` (≥2 s, ≤15 MB; replaces soundtrack), `seed`, `prompt_expansion_mode`; R2V `reference_{image,video,audio}_urls` ("Image 1", "Video 1", "Audio 1"; ≤12 files; video/audio ≤15 s total) | number (R1 5–15) · `480P\|768P\|2K\|4K` | $0.05/s 480P, $0.06 768P, $0.13 2K, $0.16 4K; R2V: first 5 ref images free, then $0.08 each |
| `minimax/h3-max/{text,image,reference}-to-video` (2026-08-26) | same family; out `expanded_prompt`, `timings` | number 0.92–15 · `480P\|768P\|1080P` | standard from 2026-11-16: $0.05 / $0.08 / $0.16 per s; R2V includes 4,096 ref tokens, then $0.02/1k |
| `minimax/h3-max-turbo/{text,image,reference}-to-video`, `minimax/h3-max-turbo/extend-video` | same | same | about half of Max (promo math gives standard $0.025 / $0.04 / $0.08 per s); turbo extend $0.025 / $0.04 / $0.08 / $0.16 (2K) |
| `minimax/h3/{text,image,reference}-to-video/lora` | `loras:[{path,scale}]` (train with `minimax/h3/*/trainer`) | — | $0.0625/s 480P … $0.20/s 4K |
| `fal-ai/minimax/hailuo-2.3/{standard,pro}/{text,image}-to-video`, `fal-ai/minimax/hailuo-2.3-fast/{standard,pro}/image-to-video` | `image_url`, `prompt_optimizer` | std "6"/"10" | pro $0.49 per video; std $0.28 (6 s) / $0.56 (10 s) |
| `fal-ai/minimax/hailuo-02/{standard,pro}/{text,image}-to-video`, `fal-ai/minimax/hailuo-02-fast/image-to-video` | 02 Pro I2V has `end_image_url` | — | pro I2V $0.08/s ($0.48 per 6 s) |

### 9.5 Alibaba: Wan and Happy Horse

| Endpoint(s) | Key inputs | Duration · res · AR | Price |
|---|---|---|---|
| `alibaba/wan-3.0/{text,image,reference}-to-video` (2026-08-24) | I2V **`start_image_url`** + `end_image_url`; `audio` (bool, true); `enable_prompt_expansion`; `enable_thinking` (+ `file_url` / `web_url` docs as source); R2V `reference_image_urls` ≤10, `reference_video_urls` ≤5 (≤15 s total, ≥16 fps, billed), `reference_audio_urls` ≤5; out `actual_prompt`, `duration`, `seed` | int 2–30 (`null` = smart) · 480p/720p/1080p · adaptive + 5 ratios | $0.05/s 480p, $0.10 720p, $0.20 1080p |
| `alibaba/wan-3.0-prime/{text,image,reference}-to-video` | same schema | same | $0.068 / $0.14 / $0.28 per s |
| `fal-ai/wan/v2.7/{text,image,reference}-to-video`, `fal-ai/wan/v2.7/edit-video` | I2V: `image_url` **or** `video_url` (continue from a 2–10 s clip, ≤100 MB), `end_image_url`, `audio_url` (driving audio 2–30 s); edit: `video_url` (2–10 s), `reference_image_url`, `audio_setting auto\|origin` | int 2–15 · 720p/1080p | $0.10/s 720p, $0.15/s 1080p (R2V bills input + output) |
| `wan/v2.6/{text-to-video,image-to-video,image-to-video/flash}` | `audio_url` (BGM), `multi_shots`, `[0-3s]` shot syntax | string "5"/"10"/"15" · 720p/1080p | $0.10 / $0.15 per s; flash $0.05 / $0.075 |
| `fal-ai/wan-25-preview/{text,image}-to-video` | `audio_url` | "5"/"10" · 480p–1080p | $0.05 / $0.10 / $0.15 per s |
| `alibaba/happy-horse/v1.1/{text,image,reference}-to-video`, `alibaba/happy-horse/video-edit` | R2V `image_urls` (character1…9), 3–15 s; edit with ≤5 refs | 720p/1080p · 9 ratios | $0.14 / $0.18 per s; video-edit $0.28/s 720p (input + output) |

### 9.6 Lightricks LTX

| Endpoint(s) | Key inputs | Duration · res | Price |
|---|---|---|---|
| `fal-ai/ltx-2.3/{text,image}-to-video` (+`/fast`) | `end_image_url`, `generate_audio`, `fps 24\|25\|48\|50`, AR `auto\|16:9\|9:16` | int 6/8/10 (fast up to 20) · 1080p/1440p/2160p | $0.08/s 1080p, $0.16 1440p, $0.32 2160p; fast $0.06 / $0.12 / $0.24 |
| `fal-ai/ltx-2.3/{extend-video,audio-to-video,retake-video,reframe}` | extend: `video_url`, `duration` 2–20, `mode start\|end`, `context` s; A2V: `audio_url` 2–20 s (+ optional image); retake: `start_time`, `duration`, `retake_mode replace_audio\|replace_video\|replace_audio_and_video`; reframe: AR 1:1/4:5/5:4/9:16/16:9 (≤60 s) | — | $0.10/s |
| `lightricks/ltx-2.5/{text,image}-to-video/{pro,fast}` (2026-08-11) | **`camera_motion`** enum, `end_image_url`, `generate_audio` | pro 6/8/10/auto · 720p/1080p; fast up to 20 s · up to 2160p | pro $0.12/s 720p, $0.17 1080p; fast $0.09 / $0.13 / $0.19 / $0.30 |
| `lightricks/ltx-2.5/audio-to-video/{pro,fast}` | `audio_url`, `image_url` | follows audio | pro $0.17/s, fast $0.13/s of input audio |
| `fal-ai/ltx-2.3-22b/*` (open weights; also `/distilled/*` and `/lora`) | many knobs incl. `camera_lora`, `loras`, `num_frames`; extend `forward\|backward` | — | ≈$0.0016 per MP of video (121 f @720p ≈ $0.18) |
| `fal-ai/ltx-2.3-quality/*` | quality tier + special apps (`hdr`, `deblur`, `colorization`, `day-to-night`, `clean-plate`, `inpaint`, `outpaint`, `render-to-real` …) | — | ≈$0.0024 per MP |

### 9.7 Other video families

| Endpoint(s) | Key inputs | Duration · res | Price |
|---|---|---|---|
| `pixverse/v6/max/{text,image}-to-video` † (2026-11-11) | `generate_audio_switch`, `generate_multi_clip_switch`, `thinking_type`, `style`, `seed`, `negative_prompt` | int 1–15 · 360p–1080p | 720p $0.099/s (no audio) / $0.135 (audio); 1080p $0.198 / $0.252 |
| `fal-ai/pixverse/v6/{text-to-video,image-to-video,transition,extend}` | transition: `first_image_url` + `end_image_url` | 1–15 · 360p–1080p | 720p $0.045 / $0.06; 1080p $0.09 / $0.115 per s |
| `fal-ai/pixverse/c1/{text-to-video,image-to-video,reference-to-video,transition}` | R2V `image_references[{image_url, ref_name, type: subject\|background}]` (`@ref_name`) | 1–15 | 720p $0.05 / $0.065 per s |
| `luma/agent/ray/v3.2/{text-to-video,image-to-video,video-to-video,reframe}` (2026-06-09) | I2V `image_url`, `end_image_url`, `keyframes` + `keyframe_indexes` (≤64); `loop`, `hdr`, `exr_export`; V2V `edit_strength adhere_1…reimagine_3` | "5s"/"10s" · 540p/720p/1080p | T2V $0.50 / $1.00 / $2.00 per 5 s; I2V $0.15 / $0.30 / $1.20 per 5 s; V2V $0.72 / $1.08 / $2.16 per 5 s; reframe $0.06 / $0.12 / $0.36 per s |
| `fal-ai/vidu/q4/{image-to-video,reference-to-video}` (2026-10-07) | R2V `reference_image_urls` ≤12, `reference_audio_urls` ≤3 (3–12 s voices), `audio`; out `cover_image` | int 3–16 · 540p–4K | promo until 11-30 $0.0315–$0.273/s; standard $0.045 (540p), $0.095 (720p), $0.12 (1080p), $0.19 (2K), $0.39 (4K) per s |
| `fal-ai/vidu/q3/{text,image}-to-video` (+`/turbo`), `fal-ai/vidu/q3/reference-to-video/mix`, `fal-ai/vidu/start-end-to-video`, `fal-ai/vidu/q2/video-extension/pro` | Q3 `end_image_url`, `audio` | Q3 1–16 · 360p–1080p | Q3 $0.07/s (360/540p), ×2.2 at 720p/1080p; turbo half; start-end $0.20 per 4 s |
| `blackforestlabs/flux-3/{text-to-video,image-to-video,first-last-frame-to-video,keyframes-to-video,extend-video,edit-video}` (+`*/draft`, `draft-enhance`) | keyframes `[{frame_index (24 fps), image_url}]` ≤10; `generate_audio`; `safety_tolerance` | "auto"/5–20 · 720p–2160p · 8 ratios | $0.17/s 720p, $0.29 1080p, $0.32 2K, $0.47 4K; draft $0.06/s; extend $0.41 / $0.53; edit $0.03/s |
| `blackforestlabs/flux-3-max/{text,image,keyframes}-to-video` (2026-10-19) | + `seed`, `reasoning_level low\|high` | 5–20 · 720p–4K | regular $0.17 / $0.29 / $0.40 / $0.80 per s (35% off until 2026-12-07) |
| `xai/grok-imagine-video/v1.5/{text,image,reference}-to-video`, `/v1.5/lite/{text,image}-to-video`, `/extend-video`, `/edit-video` | I2V `end_image_url` + `keyframes`, `generate_audio`; R2V refs ≤7 (+$0.01 each); edit ≤854×480, truncated to 8 s | int 1–15 · 480p/720p/1080p | v1.5 $0.08 / $0.14 / $0.25 per s; lite $0.02 / $0.03 / $0.14; extend/edit $0.05/s 480p ($0.07 720p) + $0.01/s input |
| `heygen/heygen-video/{text,image,reference}-to-video` (2026-10-21) | `prompt_enhancement turbo\|quality\|ultraquality\|disabled`, R2V image/video/audio refs | int 5–30 · 480p/768p/1080p/2k | regular $0.02/s (480/768p), $0.06/s (1080p/2K) |
| `fal-ai/framepack`, `fal-ai/framepack/f1`, `fal-ai/framepack/flf2v` | open-weights long I2V; `num_frames` 30–900 | 480p/720p · 16:9/9:16 | GPU-time (no price string) |
| `tbc/mischief-1/image-to-video` (2026-10-30) | ultra cheap | 3/5 s · 480p/720p | $0.005 / $0.01 per s |
| Also live: `fal-ai/kandinsky6-pro/*`, `fal-ai/kandinsky6-lite/*`, `fal-ai/longcat-video/*`, `fal-ai/hunyuan-video` (+`-image-to-video`), `fal-ai/magi-distilled/*`, `fal-ai/ovi`, `fal-ai/krea-wan-14b/text-to-video` | see Appendix A | | |

**Higgsfield models**: not hosted on fal (no `higgsfield*` IDs in 1,760 registry entries or in any client type map). Higgsfield exposes its own API (`https://api.higgsfield.ai`, ids like `higgsfield-ai/soul/standard`) `[docs-summary]`. This is a separate provider adapter.

---

## 10. Continuous-movie building blocks

This is how our Director makes "one prompt → a movie that keeps going". All IDs are live `[registry]` unless tagged.

| Technique | Endpoints and params |
|---|---|
| **Long single calls** | Kling 4.0 up to 30 s (`multi_prompt` shots), Seedance 2.5 up to 30 s, Wan 3.0 up to 30 s, HeyGen Video up to 30 s, FLUX 3 up to 20 s, LTX 2.3/2.5 fast up to 20 s, FramePack up to 900 frames |
| **Native extend** (feed the previous clip) | `minimax/h3-max/extend-video` (source 1.625–60 s, ≤50 MB; `output: "extended"` returns source + new footage, `"continuation"` returns a clip starting with a 1.625 s overlap; `duration` = new seconds; `reference_audio_urls`; `enable_prompt_expansion`) · `minimax/h3-max-turbo/extend-video` · `google/gemini-omni-flash/v1.2/extend` (3–10 s new; input not billed) · `fal-ai/veo3.1/extend-video` and `/fast/extend-video` (+7 s, 720p) · `blackforestlabs/flux-3/extend-video` (5–20 s, `/draft` variant) · `fal-ai/ltx-2.3/extend-video` (2–20 s, `mode start\|end`, `context`) · `fal-ai/ltx-2.3-22b/extend-video` (`extend_direction forward\|backward`) · `fal-ai/pixverse/v6/extend` · `fal-ai/vidu/q2/video-extension/pro` (2–7 s) · `xai/grok-imagine-video/extend-video` · `fal-ai/wan/v2.7/image-to-video` with `video_url` · Seedance 2.5 R2V `task:"extension"` + `video_urls` |
| **Last-frame chaining** | Seedance 2.x/2.5 `return_last_frame: true` returns `last_frame` (image) to use as the next `image_url`. For any other model, run `fal-ai/ffmpeg-api/extract-frame` (`frame_type: "last"`) or local ffmpeg, then pass it as the next `start_image_url` / `image_url`. Use first+last-frame endpoints to land on planned keyframes |
| **Keyframe storyboards** | `kling/v4/image-to-video` (start + ≤8 middle + end), `blackforestlabs/flux-3/keyframes-to-video` (≤10 at frame indexes), `luma/agent/ray/v3.2/image-to-video` (≤64 keyframes) |
| **Insert / repair inside a cut** | `minimax/h3-max/insert-video` (`start_time`, `resume_time`, refs, `color_match`), `fal-ai/ltx-2.3/retake-video` (`start_time`, `duration`, `retake_mode`), `kling/v4/video-to-video/edit`, `google/gemini-omni-flash/v1.2/edit` |
| **Consistent cast** | Kling 4.0 `elements` with `voice_id` (from `fal-ai/kling-video/create-voice`); Seedance 2.5 R2V (≤30 images, ≤10 voice/audio refs); Vidu Q4 R2V (≤12 images + ≤3 voices); Wan 3.0 R2V; MiniMax H3 R2V; Veo 3.1 R2V; trained LoRAs (`minimax/h3/*/lora`, LTX LoRA) |
| **Audio continuity** | MiniMax `target_audio_url` (pin the soundtrack), Wan 2.7 `audio_url` (audio-driven), LTX 2.5/2.3 audio-to-video, MiniMax extend `reference_audio_urls`, Seedance `audio_urls`; final mix in our FFmpeg renderer |
| **Server-side assembly** (optional; we render locally with FFmpeg anyway) | `fal-ai/ffmpeg-api/compose` (`tracks[]`), `merge-videos`, `merge-audio-video`, `loudnorm`, `fal-ai/workflow-utilities/{trim-video,scale-video,auto-subtitle,interleave-video,blend-video}` |
| **Live / endless** | `vast/eden-live-14b-video` (and `-5b-video`, `-game`): WebRTC sessions (`sdp` offer, `session_id`, `ice_servers`), $0.01/s (14B) or $0.0035/s (5B), 10 s minimum. `decart/lucy-2-6/realtime` (restyle a live stream). Both need `fal.realtime.open()` (experimental in client 1.11) `[registry]` `[verified: C1 README]` |

---

## 11. Catalog: image generation and editing

| Endpoint(s) | Key inputs | Price |
|---|---|---|
| `fal-ai/nano-banana-pro`, `fal-ai/nano-banana-pro/edit` (Gemini 3 Pro Image) | `image_urls[]` (edit), `resolution 1K\|2K\|4K`, `aspect_ratio` (incl. `auto`, 4:1, 1:4, 8:1, 1:8), `num_images`, `enable_web_search`, `system_prompt`, `safety_tolerance`, `seed`; out `images[]`, `description` | $0.15/img; 4K ×2; web search +$0.015 |
| `fal-ai/nano-banana-2`, `/edit` (Gemini 3.1 Flash Image) | + `resolution 0.5K…4K`, `enable_image_search`; edit also takes `video_url`, `audio_url`, `pdf_url` as context | $0.08/img; 0.5K ×0.75, 2K ×1.5, 4K ×2 |
| `google/nano-banana-2.1`, `/edit` † (2026-10-06) | `thinking_level minimal\|medium\|high`, `resolution 1K\|2K\|4K`, edit `video_url` (YouTube OK), `pdf_url` | tokens: $1.764/M in, $35.294/M image out |
| `fal-ai/nano-banana`, `/edit` (2.5 Flash) | `image_urls[]` | $0.0398/img |
| `google/nano-banana-lite`, `/edit` | fixed 1K | tokens ($37.50/M image out) |
| `bytedance/seedream/v5.5/text-to-image`, `/edit`, `/layerize` † (2026-11-12) | `image_size` (presets, `auto_1K\|auto_1.5K\|auto_2K` or custom), `num_images` 1–6, `background auto\|opaque\|transparent`, `watermark`; edit `image_urls[]` | $0.03 (1K/1.5K), $0.0405 (2K); edit +$0.012 per input image per output |
| `bytedance/seedream/v5/pro/{text-to-image,edit,layerize}` (+`/us/…` †) | edit ≤10 refs; `enhance_prompt_mode` | $0.0675 (≤1536²), $0.135 (≤2048²); +$0.0045 per extra input |
| `bytedance/seedream/v5/flash/{text-to-image,edit,layerize}` | ≤10 refs | not in registry |
| `fal-ai/bytedance/seedream/v4.5/{text-to-image,edit}` | `image_size` incl. `auto_2K\|auto_4K`, `max_images` (multi-image) ≤10 refs | $0.04/img `[docs-summary]` |
| `blackforestlabs/flux-3/text-to-image`, `/edit-image` (2026-10-01) | `resolution 768sq\|1k\|1.5k\|2k\|4k`, 15 aspect ratios, edit ≤10 `image_urls`, `enable_prompt_expansion`, `safety_tolerance` | $0.041 (768²), $0.048 (1K), $0.07 (1.5K), $0.10 (2K), $0.607 (4K) |
| `blackforestlabs/flux-3/klein/{text-to-image,edit-image}` (+`/lora`) | fast/cheap | $0.008–$0.036/img; LoRA $0.012/MP |
| `fal-ai/flux-2-pro`, `/edit`, `/outpaint` | `image_size`, `image_urls[]`, `safety_tolerance`, `seed`; outpaint `expand_{top,bottom,left,right}` | $0.03 first MP + $0.015 per extra MP (in + out) |
| `fal-ai/flux-2-max`, `/edit` | same | $0.07 first MP + $0.03 per extra MP |
| `fal-ai/flux-2-flex`, `/edit` | + `guidance_scale`, `num_inference_steps` | $0.05/MP (in + out) |
| `fal-ai/flux-2`, `/edit` (≤4 refs), `/lora`, `/lora/edit` | dev weights, `loras` ≤3 | edit $0.012/MP; LoRA $0.021/MP |
| `fal-ai/flux-pro/kontext`, `/kontext/max`, `/kontext/multi`, `/kontext/max/multi` | `image_url` or `image_urls`, `aspect_ratio`, `guidance_scale`, `safety_tolerance` | ≈$0.04 (pro), $0.08 (max) `[docs-summary]` |
| `openai/gpt-image-2`, `/edit` (≤16 refs, `mask_url`) | `image_size` (multiples of 16, max edge 3840, AR ≤3:1), `quality auto\|low\|medium\|high`, `background transparent\|opaque\|auto`, `output_compression` | tokens: text $5/M in, $10/M out; image $8/M in, $30/M out |
| `openai/gpt-image-2.5/{flare,sunburst}/{text-to-image,edit}`, `openai/gpt-image-2.6/{flare,sunburst}/{text-to-image,edit}` † (2026-11-04) | + `quality xhigh\|max`; 2.6 adds `reasoning_effort`, `output_format gif\|svg`, `frame_count` / `frame_duration_ms` (animated), `svg_model` | same token rates |
| `fal-ai/gpt-image-1.5`, `/edit` | `quality`, `input_fidelity`, `mask_image_url` | per-quality per-image + tokens |
| `ideogram/v4.6`, `/edit` † (2026-11-19) | `quality very_low…high`, `background`, `num_images` 1–8 | ≤2K: $0.008 / $0.03 / $0.06 / $0.10; >2K: $0.06 / $0.12 / $0.20 |
| `ideogram/v4.5`, `/edit` | edit: `mask_url`, `context_window`, `edit_precision`, `reference_image_urls` | $0.03 / $0.06 / $0.10 (low/med/high); edit $0.008–$0.22 |
| `ideogram/v4` (+`/fast`, `/instant`, `/image-to-image`, `/lora`, `/tiling`) | `rendering_speed TURBO\|BALANCED\|QUALITY`, `expansion_model` | $0.0075 / $0.015 / $0.025 per MP |
| `fal-ai/ideogram/v3` (+`/edit` with `mask_url`, `/remix`, `/reframe`, `/replace-background`), `fal-ai/ideogram/character(/edit,/remix)` | `style_preset` (60+), `style_codes`, `color_palette`, `image_urls` (style refs) | $0.03 / $0.06 / $0.09 (TURBO/BALANCED/QUALITY); character $0.10 / $0.15 / $0.20 |
| `fal-ai/recraft/v4.1/{text-to-image,pro/text-to-image,text-to-vector,pro/text-to-vector}`, `recraft/v4.1/flash/text-to-image` | `colors[]`, `background_color` (RGB), `image_size` | flash $0.007; others not in registry (≈$0.035–0.05 std, Pro ≈$0.25–0.30 `[docs-summary, conflicting]`) |
| `alibaba/qwen-image-3/text-to-image`, `/edit` (1–3 refs, "image 1") | `image_size` 512–2048, `negative_prompt`, `enable_prompt_expansion` | $0.04 (1K), $0.075 (2K) |
| `fal-ai/qwen-image-2512`, `fal-ai/qwen-image-edit-2511` (≤4 refs), `fal-ai/qwen-image-edit-2511-multiple-angles`, `fal-ai/qwen-image-layered` | open weights, LoRA variants | 2512 $0.02/MP; layered $0.05 |
| `krea/v3/text-to-image`, `/edit` (1–8 refs, `<image-N>` tags, `regions`) (+`/lora`) | `model berry\|jam`, `reasoning_level` | $0.025/MP (output + refs); LoRA $0.05/MP |
| `kling/v4/text-to-image`, `/image-to-image`, `/long-image` † (2026-11-17) | 2K/4K/8K | $0.063 (2K), $0.094 (4K), $0.157 (8K) + $0.003 per ref |
| `fal-ai/kling-image/o3/{text-to-image,image-to-image}` | `elements`, `result_type single\|series` | $0.028 (1K/2K), ×2 at 4K |
| `luma/agent/uni-1/v1/{text-to-image,edit,max,max/edit}` | `enable_web_search`, `style auto\|manga` | $0.042/img; max $0.102 |
| `microsoft/mai-image-2.7`(+`/flash`)`/{text-to-image,edit}` † (2026-11-17) | `resolution 1K\|2K`, `background` | tokens ($5/M text in, $34/M image out ≈ $0.035 per 1024²) |
| `minimax/h3-image/{text-to-image,edit}` (+`/highspeed`) † | `loras`, `num_images` ≤10 | tokens ($2.30/M text in, $3.80/M image out) |
| `xai/grok-imagine-image/v2.0/{text-to-image,edit}` (≤5 refs) | `quality`, `resolution 1k\|1.5k\|2k` | $0.04 / $0.06 (1K low/med), $0.06 / $0.08 (2K); +$0.01 per input |
| Also: `fal-ai/wan/v2.7/{text-to-image,pro/text-to-image,edit}`, `wan/v2.6/text-to-image`, `fal-ai/hidream-o1-image`, `fal-ai/z-image/turbo`, `fal-ai/hunyuan-image/v3/*`, `bria/fibo-2/*` ($0.04) | | |

---

## 12. Catalog: inpaint, relight, background removal, swap, try-on

| Task | Endpoints (key inputs) | Price |
|---|---|---|
| Inpaint / fill | `fal-ai/flux-pro/v1/fill` (`image_url`, `mask_url`, `prompt`), `fal-ai/ideogram/v3/edit` (`mask_url`), `ideogram/v4.6/edit`, `fal-ai/qwen-image-edit/inpaint` (`strength`), `fal-ai/flux-kontext-lora/inpaint` (`reference_image_url`), `fal-ai/bria/genfill`, `bria/genfill/v2`, `fal-ai/z-image/turbo/inpaint`, `openai/gpt-image-2/edit` (`mask_url`) | e.g. ideogram v3 $0.03–0.09 |
| Erase / object removal | `fal-ai/flux-pro/v1/erase` (`mask_url`, `dilate_pixels`), `fal-ai/object-removal` (+`/mask` with `mask_expansion` 0–50 and `model low…best_quality`, `/bbox`), `fal-ai/bria/eraser`, `fal-ai/finegrain-eraser(/mask,/bbox)`, `bria/fibo-edit/erase_by_text` | erase $0.03 first MP; object-removal $0.006–$0.024 |
| Outpaint / expand | `fal-ai/flux-2-pro/outpaint` (`expand_*` px), `fal-ai/bria/expand` (`canvas_size`, `original_image_location`), `bria/fibo-edit-1.5/expand` ($0.04), `fal-ai/ideogram/v3/reframe` | flux-2-pro outpaint same as /edit |
| Relight | `fal-ai/iclight-v2` (`prompt`, `initial_latent Left\|Right\|Top\|Bottom`, `mask_image_url`), `bria/fibo-edit/relight` (`light_direction`, `light_type`), `fal-ai/image-apps-v2/relighting` (18 `lighting_style` presets), **video**: `minimax/h3-max/relight` (`video_url` ≤15 s + `reference_image_url`) | H3 relight $0.05–0.32/s |
| BG removal (image) | `bria/rmbg-3` † ($0.018), `fal-ai/bria/background/remove` ($0.018; $0.03 with prompt), `fal-ai/birefnet/v2` (`model` incl. Matting/Portrait, up to 2304², `output_mask`), `pixelcut/background-removal` (`output_format rgba\|alpha\|zip`), `fal-ai/imageutils/rembg`, `bria/guided-remove-background` ($0.03) | |
| BG replace | `fal-ai/ideogram/v3/replace-background`, `bria/replace-background` | |
| BG removal (video) | `bria/video/background-removal/v3` ($0.05/s; `background_color`, `output_container_and_codec` incl. `webm_vp9`, `mov_proresks`), `veed/video-background-removal` (+`/fast`, `/green-screen`; $0.0225 per 30 frames), `fal-ai/birefnet/v2/video` (`mask_video`), `pixelcut/video-background-removal`, `lightricks/ltx-2.5/alpha-gen` † ($0.10/s 1080p) | |
| Face / character swap | **There is no dedicated live face-swap endpoint** (`easel-ai/advanced-face-swap` existed in client 1.7 types and is gone). Options: `fal-ai/pixverse/swap` (video; `mode person\|object\|background`, `image_url`, `keyframe_id`; $0.15–0.40 per 5 s), `minimax/h3-max/recast` (recast characters in a video with `reference_image_urls`; $0.085/s 768p), `fal-ai/wan/v2.2-14b/animate/replace` (delisted), or identity-preserving generation (`fal-ai/flux-pulid`, Nano Banana / Seedream / Kling edit with a face ref) | |
| Virtual try-on | `fal-ai/fashn/tryon/v1.6` (`model_image`, `garment_image`, `category tops\|bottoms\|one-pieces\|auto`, `mode performance\|balanced\|quality`), `google/virtual-try-on` (`person_image_url`, `product_image_url`; $0.075), `bria/fibo-edit-1.5/virtual-try-on` (`garment_image_urls[]`; $0.04), `fal-ai/flux-pro/v1/vto` ($0.0375 first MP …), `fal-ai/image-apps-v2/virtual-try-on`, `fal-ai/cat-vton`, `decart/lucy2-vton/realtime` | |

---

## 13. Catalog: upscale and interpolation

| Endpoint | Key inputs | Price |
|---|---|---|
| `topaz/upscale/image/precision` | `model` (Standard V2, High Fidelity V3/V2, Low Resolution V2, CGI, Text Refine, Faces), `upscale_factor`, `face_enhancement*`, `denoise`, `sharpen`, `fix_compression` | $0.08 per started 24 MP of output |
| `topaz/upscale/image/generative` | `model` (Wonder 4/3.5/3/2, Recover 3, Standard MAX, Redefine…), `creativity`, `detail`, `prompt`, `autoprompt` (≤256 MP) | $0.08 per started 8 MP (Wonder 3/3.5) or 4 MP (others) |
| `topaz/upscale/image/creative` | `model` (Bloom 2, Bloom, Bloom Realism) | $0.08 per started 2 MP |
| `topaz/upscale/video/precision` | `model` (Proteus, Iris, Artemis, Dione, Gaia, Rhea, Theia …), `upscale_factor`, `target_fps`, `H264_output` | $0.10 per 10 s @720p, $0.20 @1080p, $0.60 @4K |
| `topaz/upscale/video/generative` | `model` (Starlight Precise 2.6, HQ, Mini, Sharp, Fast 2) | 10 s @30 fps: $1.20 (≤1080p) / $2.60 (4K); Fast 2 $0.60 / $1.30; ×2 at 60 fps |
| `topaz/upscale/video/creative` | Astra 2: `creativity`, `realism`, `prompt` | 10 s @30 fps: $3.00 / $5.00 (4K) |
| `topaz/interpolate/video`, `topaz/sdr-to-hdr/video`, `topaz/denoise/video`, `topaz/deblur/video` | Apollo/Chronos/Aion; `slowdown_factor` ≤8, `target_fps` | interpolate 10 s 30→60 fps $0.30 (1080p); SDR→HDR $2.40 per 10 s |
| `fal-ai/seedvr/upscale/image`, `fal-ai/seedvr/upscale/video` (SeedVR2) | `upscale_mode factor\|target`, `target_resolution 720p…2160p`, `noise_scale`, `output_format` | video $0.001 per MP of output (1080p × 121 frames ≈ $0.25) |
| `openimaginglab/flashvsr-plus` † (2026-11-10) | `upscale_factor` 1–4, `model turbo\|base\|v1`, `temporal_compression 1\|2\|4`, `preserve_audio` | $0.0005 per output MP (×2 / ×4 with less temporal compression) |
| `fal-ai/bytedance-upscaler/upscale/video` | `target_resolution 1080p…8k`, `enhancement_preset` (aigc, old_film…), `enhancement_tier`, `target_fps` | $0.0072/s (1080p) … $0.1148/s (8K) @30 fps |
| `clarityai/crystal-video-upscaler`, `clarityai/crystal-upscaler` | `scale_factor` (≤5K) | video $0.10 per MP per s |
| `blackforestlabs/flux-video-upscale` | `upscale_factor`, `creativity 0\|1` (≤20 s, 50 MB) | precise $0.084/s (1080p), $0.15 (2K), $0.33 (4K); creative higher |
| `lightricks/ltx-2.5/upscale` † (to 1080p/4k/8k), `lightricks/ltx-2.5/hdr` † | | $0.08 / $0.30 / $1.20 per input s |
| `google/gemini-omni-flash/v1.2/upscale` † | `resolution 720p\|1080p\|4k` | ≈$0.041–$0.1638/s |
| `bria/video/increase-resolution` (2×/4×), `fal-ai/video-upscaler`, `fal-ai/kandinsky6-vsr` (delisted), `fal-ai/flashvsr/upscale/video` (delisted; use flashvsr-plus) | | |
| Image others: `fal-ai/clarity-upscaler`, `fal-ai/recraft/upscale/{crisp,creative}`, `fal-ai/ideogram/upscale`, `bria/increase-resolution`, `fal-ai/aura-sr` | | |
| Frame interpolation: `fal-ai/rife/video`, `fal-ai/film/video` | `num_frames`, `use_scene_detection`, `loop` | $0.0013 per compute s |

---

## 14. Catalog: lipsync and talking avatars

| Endpoint | Key inputs | Price |
|---|---|---|
| `fal-ai/sync-lipsync/v3` (sync-3) | `video_url`, `audio_url`, `sync_mode cut_off\|loop\|bounce\|silence\|remap`, `options` | $8/min (≈$0.133/s) `[docs-summary]` |
| `fal-ai/sync-lipsync/v3/image-to-video` (avatar) | `image_url`, `audio_url` | $0.1333/s |
| `fal-ai/sync-lipsync/v2` (`model lipsync-2\|lipsync-2-pro`), `/v2/pro` | `video_url`, `audio_url`, `sync_mode` | v2 $3/min |
| `fal-ai/sync-lipsync/react-1` | `emotion*` (happy/sad/angry/disgusted/surprised/neutral), `model_mode lips\|face\|head`, `temperature`, ≤15 s | — |
| `fal-ai/kling-video/lipsync/audio-to-video`, `/text-to-video` | video 720–1920 px; audio 2–60 s ≤5 MB; text ≤120 chars + `voice_id` (≈46 presets) | $0.014 per input s (rounded up to 5 s) |
| `fal-ai/kling-video/ai-avatar/v2/{pro,standard}` | `image_url`, `audio_url`, `prompt` | pro $0.115/s, std $0.0562/s `[docs-summary]` |
| `bytedance/omnihuman/v2` (2026-10-15), `fal-ai/bytedance/omnihuman/v1.5` | v2: audio 4–300 s ≤15 MB; v1.5: `resolution 720p\|1080p` (1080p ≤30 s audio, 720p ≤60 s), `turbo_mode`, `mask_url` | v1.5 $0.16/s `[docs-summary]`; v2 not listed |
| `heygen/avatar-6/{image-to-video,identity-to-video,ref-video-to-video}` + `/turbo/*` † (2026-11-17) | `image_url` / `avatar` preset / `video_url` + `audio_url`, `motion_prompt`, `motion_expressiveness`, `resolution 1080p\|2k` | $0.10/s (1080p), $0.145/s (2K); turbo $0.05 / $0.0875 |
| `fal-ai/heygen/avatar4/image-to-video`, `fal-ai/heygen/avatar5/digital-twin`, `fal-ai/heygen/v3/lipsync/{precision,speed}`, `fal-ai/heygen/v2/translate/*`, `fal-ai/heygen/v3/video-agent` | voices, captions, background | avatar4 / avatar5 $0.10/s |
| `veed/fabric-1.0` (+`/fast`, `/text`) | `image_url`, `audio_url` or `text` + `voice_description`, `resolution 480p\|720p` | $0.08/s 480p, $0.15/s 720p (fast $0.10 / $0.20) |
| `veed/lipsync/v2` | `video_url`, `audio_url` | $0.07/s |
| `minimax/h3-max/lip-sync/image-to-video` (2026-09-18) | `image_url`, `audio_url` (**up to 15 min**), `resolution 480P…2K`, `enable_transcription` | $0.05–$0.32/s; ×1.2 over 15 s |
| `fal-ai/creatify/aurora` | `image_url`, `audio_url`, guidance scales, 480p/720p | $0.07 / $0.14 per s |
| `fal-ai/latentsync` | `video_url`, `audio_url`, `loop_mode` | $0.20 up to 40 s, then $0.005/s |
| `fal-ai/pixverse/lipsync` | `video_url` + `audio_url` or `text` + `voice_id` | $0.04/s; TTS $0.24 per 100 chars |
| `fal-ai/live-portrait` (+`/image`) | expression and pose sliders | — |
| Delisted: `fal-ai/infinitalk` (+`/video-to-video`, `/single-text`), `fal-ai/ai-avatar/*`, `fal-ai/longcat-single-avatar/*`, `fal-ai/wan/v2.2-14b/speech-to-video`, `fal-ai/echomimic-v3`, `fal-ai/musetalk`, `fal-ai/flashhead`, `fal-ai/davinci-magihuman` `[registry]` | | |

---

## 15. Catalog: video-to-video edit, motion transfer, camera

| Task | Endpoints | Price |
|---|---|---|
| Instruction edit / restyle | `kling/v4/video-to-video/edit`, `kling/v4/flash/video-to-video` †, `fal-ai/kling-video/o3/{standard,pro,4k}/video-to-video/edit` (3–15 s, 720–3840 px, ≤200 MB; `keep_audio`), `fal-ai/kling-video/o1/video-to-video/edit`, `google/gemini-omni-flash/v1.2/edit` †, `fal-ai/wan/v2.7/edit-video`, `alibaba/happy-horse/video-edit`, `luma/agent/ray/v3.2/video-to-video` (`edit_strength`), `xai/grok-imagine-video/edit-video`, `blackforestlabs/flux-3/edit-video` ($0.03/s), `decart/lucy-restyle`, Seedance 2.5 R2V `task:"editing"` | O3 pro $0.168/s; 4K $0.42/s |
| Reference V2V (new shot conditioned on a clip) | `fal-ai/kling-video/o3/*/video-to-video/reference`, `fal-ai/kling-video/o1/video-to-video/reference`, `fal-ai/ltx-2.3-22b/reference-video-to-video` (IC-LoRA) | O3 pro $0.168/s |
| Motion transfer (image + driving video) | `fal-ai/kling-video/v3/{pro,standard}/motion-control` (`image_url`, `video_url`, `character_orientation image\|video` (video ≤30 s), `keep_original_sound`, face `elements`), `fal-ai/kling-video/v2.6/{pro,standard}/motion-control`, `fal-ai/bytedance/dreamactor/v2` (≤30 s), `minimax/h3-max/recast` | Kling MC v3 pro $0.168/s, std $0.126/s, v2.6 std $0.07/s `[docs-summary]` |
| Character replace / animate (Wan Animate) | `fal-ai/wan/v2.2-14b/animate/{move,replace}`, `fal-ai/wan-vace-14b` (+`/pose`, `/depth`, `/inpainting`, `/outpainting`, `/reframe`), `fal-ai/wan-vace-apps/{video-edit,long-reframe}`, `fal-ai/one-to-all-animation/*`, `fal-ai/scail-2`: **all delisted** in the 2026-11-27 catalog (they may still answer; do not build on them). The 1.11 types still list `fal-ai/wan-22-vace-fun-a14b/*` | — |
| Camera re-render | `minimax/h3-max/camera-controls` (`free_camera_preset`: truck/pedestal/dolly/pan/tilt/roll/s_curve; `camera_trajectory`), `minimax/h3-max/3d-to-video`, `luma/agent/ray/v3.2/reframe`, `minimax/h3-max/reframe-video`, `fal-ai/ltx-2.3/reframe`, `lightricks/ltx-2.5/reframe` †; `fal-ai/lightx/recamera` (delisted) | H3 Max $0.05–0.16/s |
| Video inpaint / erase | `fal-ai/void-video-inpainting` ($0.05 per video; SAM3 mask +$0.05), `bria/video/erase/{mask,prompt,keypoints}` (<5 s), `fal-ai/ltx-2.3-quality/inpaint` | |
| **Runway Aleph** | not on fal (no Runway IDs anywhere) `[registry]` | — |

---

## 16. Catalog: audio

| Task | Endpoint | Key inputs | Price |
|---|---|---|---|
| Video → audio (Foley/SFX) | `fal-ai/mmaudio-v2` | `video_url`, `prompt`, `negative_prompt`, `duration` (8), `cfg_strength`, `num_steps`, `mask_away_clip`; out `video` (muxed) | $0.001/s `[docs-summary]` |
| | `mirelo-ai/sfx2.0/video-to-audio`, `/video-to-video` (muxed), `/text-to-audio` | `video_url` (≤8 MB), `text_prompt`, `num_samples` (2), `preserve_speech`, `return_speech` | $0.010/s per sample until 2026-12-13, then $0.015 |
| | `fal-ai/kling-video/video-to-audio` | `sound_effect_prompt`, `background_music_prompt`, `asmr_mode` → `audio` + `video` | $0.035 per video |
| | `sonilo/v1.1/{video-to-music,video-to-sound-effects,video-to-video-*,text-to-music}` | `duration`, `prompt_influence` | $0.009/s per sample |
| | `fal-ai/pixverse/sound-effects`, `cassetteai/video-sound-effects-generator`; delisted: `fal-ai/hunyuan-video-foley`, `fal-ai/thinksound` | | |
| Text → SFX | `elevenlabs/sound-effects/v3` † (`text`, `duration_seconds`, `loop`, `prompt_influence`), `fal-ai/mmaudio-v2/text-to-audio`, `fal-ai/stable-audio-3/small/sfx/*` | | |
| TTS | `elevenlabs/tts/eleven-v4`, `/eleven-v4-turbo` † (`text`, `voice` (name, default "Rachel"), `stability`, `similarity_boost`, `language_code`, `output_format` (mp3/pcm/opus), `timestamps`, `seed`) | | v4 $0.08/1k chars, turbo $0.04 `[docs-summary]` |
| | `fal-ai/elevenlabs/tts/eleven-v3` (+`multilingual-v2`, `turbo-v2.5`), `fal-ai/elevenlabs/text-to-dialogue/eleven-v3` (`inputs:[{text, voice}]`) | | v3 / multilingual $0.10/1k, turbo v2.5 $0.05/1k `[docs-summary]` |
| | `fal-ai/minimax/speech-2.8-hd`, `-turbo` (`voice_setting`, `language_boost`, `pronunciation_dict`, `audio_setting`) | | HD $0.10/1k chars `[docs-summary]` |
| | `google/gemini-3.8-flash-tts` (multi-speaker `turns` / `speakers`, `style_instructions`, 30 voices), `xai/tts/v1` ($0.015/1k), `fal-ai/inworld-tts` ($0.01/1k), `fal-ai/chatterbox/text-to-speech/multilingual` (23 langs), `fal-ai/qwen-3-tts/*`, `fal-ai/vibevoice/7b` ($0.04/min), `fal-ai/kokoro/*`, `heygen/heygen-voice` | | |
| Voice clone / design | `fal-ai/minimax/voice-clone` → `custom_voice_id` ($1.50), `fal-ai/minimax/voice-design` ($3), `fal-ai/qwen-3-tts/clone-voice/*` (speaker embedding), `fal-ai/kling-video/create-voice` → `voice_id` for Kling video, `fal-ai/elevenlabs/voice-changer`, `fal-ai/chatterbox/speech-to-speech` | | |
| Music | `elevenlabs/music/v2.5` (`prompt` or `composition_plan`, `music_length_ms` 3,000–600,000, `force_instrumental`) | | $0.60 per output minute (rounded up) |
| | `fal-ai/minimax-music/v2.6` (`prompt` ≤2000, `lyrics` ≤3500, `is_instrumental`, `lyrics_optimizer`), `minimax/music-3` (`lyrics*`, `duration` 60) | | v2.6 $0.15/song `[docs-summary]` |
| | `fal-ai/lyria3`, `fal-ai/lyria3/pro`, `google/lyria-3.5` (`prompt`, optional `image_url`; out `audio`, `lyrics`) | | ≈$0.04 / $0.08 / $0.10 `[docs-summary]` |
| | `mureka/v9.5/generate/{song,instrumental,soundtrack}` (+ many `mureka/api/*` tools: stems, extend, remix, lyrics), `fal-ai/ace-step/*` ($0.0002/s), `fal-ai/stable-audio-25/*`, `fal-ai/stable-audio-3/*`, `CassetteAI/music-generator`, `pixverse/music-video/vibemv` | | mureka $0.15 with lyrics, $0.50 prompt only |
| STT / align / dub | `fal-ai/elevenlabs/speech-to-text/scribe-v2` (`diarize`, `keyterms` ≤100; $0.008/min), `fal-ai/wizper`, `fal-ai/speech-to-text(/turbo)`, `fal-ai/elevenlabs/forced-alignment` ($0.22/hr), `fal-ai/elevenlabs/dubbing` ($0.60/min), `veed/dubbing` ($0.11/s; `/pro` $0.18/s), `fal-ai/elevenlabs/audio-isolation`, `fal-ai/demucs`, `fal-ai/sam-audio/*` | | |

---

## 17. Catalog: LoRA / character training

Training endpoints take a **zip URL** (`images_data_url`, `image_data_url` or `training_data_url`; upload via §4.2) and return `{diffusers_lora_file|lora_file: File, config_file: File}`. They are long-running: always use the queue plus a webhook `[verified: C1 types]`.

| Endpoint | Key inputs | Price | Use the LoRA with |
|---|---|---|---|
| `fal-ai/flux-lora-fast-training` | `images_data_url*`, `trigger_word`, `is_style`, `create_masks` (true), `steps` | $2 per run (scales with steps) | `fal-ai/flux-lora` (`loras:[{path, scale}]`) |
| `fal-ai/flux-lora-portrait-trainer` | `trigger_phrase`, `steps` (2500), `subject_crop`, `multiresolution_training` | $2.40 per 1,000 steps | `fal-ai/flux-lora` |
| `fal-ai/flux-2-trainer-v2`, `/edit` | `image_data_url*`, `default_caption`, `steps` (1000), `learning_rate`, `output_lora_format fal\|comfy` | $0.0064/step; edit $0.0056·steps·ref multiplier (2.11–6.95) | `fal-ai/flux-2/lora`, `/lora/edit` |
| `blackforestlabs/flux-3/klein/base/trainer`, `/edit` | `images_data_url*`, `trigger_phrase`, `resolution 512\|768\|1024`, `steps` | $0.0043/step | `blackforestlabs/flux-3/klein/*/lora` |
| `fal-ai/krea-2-trainer` | `auto_captioning Off\|Object/Character\|Style\|Custom`, `resolution 768\|1024`, `steps` (100) | $0.003/step | `fal-ai/krea-2/turbo/lora`, `krea/v3/*/lora` |
| `fal-ai/ltx23-video-trainer`, `fal-ai/ltx23-trainer-v2/{t2v,i2v,v2v,a2v,extend-*,inpaint,…}`, `fal-ai/ltx23-v2v-trainer` | `training_data_url*` (zip of videos + .txt captions), `rank 8–128`, `number_of_frames` (frames % 8 == 1), `number_of_steps` (2000), `resolution low\|medium\|high`, `trigger_phrase`, `split_input_into_scenes`, `validation[]` | $0.0048/step; v2 $0.0024/step | `fal-ai/ltx-2.3-22b/*/lora`, `fal-ai/ltx-2.3-quality/*/lora` |
| `minimax/h3/{i2v,t2v,flf2v,ref2va}/trainer` | `training_data_url*`, frames % 17 == 5, `rank`, `num_gpus` | i2v $0.01/step (×GPUs); ref2va $0.015/step | `minimax/h3/*/lora` |
| `fal-ai/ernie-image-trainer`, `fal-ai/turbo-flux-trainer`, `fal-ai/stable-audio-3-trainer`, `fal-ai/trellis-2-lora-trainer` | | | |
| Delisted on 2026-11-27: `fal-ai/flux-kontext-trainer`, `fal-ai/qwen-image-2512-trainer`, `fal-ai/qwen-image-edit-2509-trainer`, `fal-ai/z-image-turbo-trainer-v2`, `fal-ai/wan-22-trainer/*`, `fal-ai/wan-22-image-trainer`, `ideogram/v4/trainer` | | | |

Training-free character consistency (usually better UX than training): Kling 4.0 `elements` + voices, Seedance 2.5 / Vidu Q4 / Wan 3.0 / MiniMax H3 / Veo 3.1 reference endpoints, Nano Banana Pro or Seedream 5.5 multi-reference images, `fal-ai/ideogram/character`.

---

## 18. Utilities and realtime

- `fal-ai/ffmpeg-api/{compose (tracks[]), merge-videos (video_urls[], target_fps, resolution), merge-audio-video (start_offset), merge-audios, extract-frame (frame_type first|middle|last), images-to-video, loudnorm, metadata, waveform}`; `fal-ai/workflow-utilities/{trim-video, scale-video, reverse-video, blend-video, interleave-video, extract-nth-frame, auto-subtitle, audio-compressor, impulse-response, pick-image-by-index}`; `fal-ai/video-understanding`; `fal-ai/sam-3/{image,video}` (+ `-1`) for segmentation masks `[verified: C1 types]`.
- **Realtime / live** `[registry]`: `vast/eden-live-{5b,14b}-{video,game}` (WebRTC; inputs `sdp`, `type:"offer"`, `session_id`, `ice_servers`, `ice_status`, `credential_age_seconds`; $0.0035/s (5B) or $0.01/s (14B), 10 s minimum), `decart/lucy-2-6/realtime`, `decart/lucy-2-5/realtime`, `decart/lucy2-vton/realtime`, `krea/v3/realtime`, `fal-ai/flux-2/klein/realtime`. The JS client exposes `fal.realtime.open(extension, …)` with bundled `wma()`, `lucyRealtime()` and `websocket()` extensions; the README marks them **experimental** `[verified: C1 README.md]`.
- `openrouter/router/*` exists on fal (LLM routing). It is not needed; the Director uses Anthropic directly.

---

## 19. Not on fal, removed or delisted

"Delisted" means absent from the live fal catalog or schema fetch on 2026-11-27 (R1 `deprecated_reason`). Some delisted endpoints may still answer for a while.

| Model | Status on fal | Evidence | What to use instead |
|---|---|---|---|
| **Sora 2 / Sora 2 Pro** (`fal-ai/sora-2/*`) | Delisted; OpenAI shut down the Sora 2 Videos API on **2026-09-24** | R1; client 1.11 types dropped it; N | Veo 3.1 / Gemini Omni Flash 1.2 / Kling 4.0 |
| **Veo 3.1** (`fal-ai/veo3.1/*`) | **Live** in the catalog; dropped from client 1.11 types; Google retired the Gemini-API preview IDs on 2026-10-22 | R1, C1 vs C2, N | Keep it, flagged. Fall back to `google/gemini-omni-flash/v1.2/*` |
| Veo 2 / Veo 3 (`fal-ai/veo2*`, `fal-ai/veo3*`) | Veo 2 delisted; Veo 3 still listed | R1 | Veo 3.1 |
| Higgsfield (Soul, etc.) | Never on fal | R1, C1, C2, web search | Higgsfield's own API (separate adapter) |
| Runway Aleph / Gen-4 | Not on fal | R1, C1, C2 | Kling O3/V4 edit, Gemini Omni edit, Luma Ray 3.2 V2V |
| Imagen 3 / 4 (`fal-ai/imagen4/preview*`) | Removed (absent from registry entirely) | R1, C2 only | Nano Banana Pro / 2 |
| SkyReels (`fal-ai/skyreels-i2v`) | Removed | R1, C2 only | — |
| Reve 2.1 (`reve/2.1/*`) | Delisted | R1 | — |
| Moonvalley Marey (`moonvalley/marey/*`) | Delisted | R1 | — |
| InfiniteTalk (`fal-ai/infinitalk*`) | Delisted | R1 | sync-3, OmniHuman v2, HeyGen Avatar 6, MiniMax H3 Max lip-sync |
| Seedance 2.0 / 2.5 non-US IDs; Seedance 1.5 Pro | Delisted | R1 | `bytedance/seedance-2.5/{us,flash}/*`, `bytedance/seedance-2.0/{us,fast,mini}/*` |
| Luma Ray 2 (`fal-ai/luma-dream-machine/*`), Pika (`fal-ai/pika/*`), Kling 1.x/2.0/2.1, LTX-2 (`fal-ai/ltx-2/*`, `ltx-2-19b`), Wan 2.1 FLF2V, Wan 2.2 animate/VACE, MAI-Image-2.5-Pro | Removed or delisted | R1, C1 diff | newer family members |
| `fal-ai/topaz/upscale/{image,video}` (old IDs) | Delisted | R1 | `topaz/upscale/{image,video}/{precision,generative,creative}` |

---

## 20. Open questions

1. **Default output-media retention** when no lifecycle header is sent, and whether it is set per account. Until we know, always copy outputs and set `x-fal-object-lifecycle-preference`.
2. **Exact webhook signing string and retry policy** (count, backoff window, timeout) and the JWKS host (`rest.fal.ai` or `rest.alpha.fal.ai`). Verify with one live delivery.
3. **Data-URI size limit** per request; no official number was found. Our rule: upload anything above about 1 MB.
4. **Exact HTTP code when fetching an unfinished result** (400 per the docs index) and whether `status_url` returns 202 vs 200 consistently across apps.
5. **Kling 4.0 audio**: no `generate_audio` flag in either schema. Does it always generate audio, or never?
6. **Veo 3.1 longevity on fal** after Google's preview retirement (live on 2026-11-27, but missing from the 1.11 types).
7. **Prices missing from the registry** for: Seedream v5 Flash, Recraft 4.1 (std/pro/vector), Kling O1, Kling AI Avatar v2 (web: $0.115 / $0.0562 per s), OmniHuman v2, ElevenLabs SFX v3, Kling motion control (web: $0.168 / $0.126 per s), FramePack (GPU-time). Use `GET /v1/models/pricing` at boot.
8. **Typical latency per endpoint** is not published; measure it in staging.
9. Whether `x-fal-tags` values can be filtered in `/v1/models/usage` (useful for per-user billing).
10. Whether Seedance 2.0 US access requires a US entity (fal pages conflict).

---

## Appendix A: per-endpoint input signatures

Auto-generated by `scripts/gen_appendix.py` (scratch dir) from **R1** (live OpenAPI, 2026-11-27; JSON types preserved, so `"5"` is a string and `5` an integer). Endpoints that appear only in the client types are marked. Conventions:

- `name*` = required.
- `url(image|video|audio|file)` = file URL field; it accepts an https URL or, usually, a data URI.
- `"a"|"b"` = enum.
- `"3".."15" (string)` = consecutive string-integer enum.
- `[min..max]` = numeric bounds.
- `=x` = default.
- `json` = object or array (see the C1 types for its shape, e.g. `KlingV4Shot {prompt, duration?}`, `KlingV4Element {frontal_image_url?, reference_image_urls?, video_url?, voice_id?}`, `Flux3Keyframe {frame_index, image_url}`, `LoRAInput {path, scale?, weight_name?}`, `ImageReference {image_url, ref_name, type?}`).
- Omitted from every line: `enable_safety_checker` (bool, default true; disabling requires account authorization), `sync_mode` (return a data URI instead of a CDN URL; avoid it), `end_user_id`, `video_quality`, `video_write_mode`.
- † = live, but not in the `@fal-ai/client@1.11.0` type map.
- Endpoints with identical schemas are grouped on one line. Full typed definitions: `npm-falclient/node_modules/@fal-ai/client/src/types/endpoints.d.ts` (search for `"<endpoint_id>": {` in `EndpointTypeMap`).
