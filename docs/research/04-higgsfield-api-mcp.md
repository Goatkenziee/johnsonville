# 04 — Higgsfield developer surfaces: REST API, official MCP server, SDKs, CLI

Research date: 2026-11-28. Scope: how our TypeScript backend calls Higgsfield models (a) over the REST API with a
user's API key and (b) through Higgsfield's official MCP server (`https://mcp.higgsfield.ai/mcp`, OAuth), both from
our worker and from our Claude-powered Director.

**Confidence tags**
- `[verified: …]` read in source code, type definitions, a README, or a captured live `tools/list` export (path or URL given).
- `[docs-summary]` from Higgsfield's docs or help center as relayed by a search engine or by a third-party write-up
  that quotes them. These are not checked against the code.
- `[inferred]` my own conclusion from the evidence. Treat it as a hypothesis to test.

**Network note.** `docs.higgsfield.ai` and `mcp.higgsfield.ai` were unreachable from this sandbox (DNS blocked,
retried twice). I never read the live docs or the live OAuth metadata directly. The best primary evidence came from
these sources, all read in full:
- the official SDK packages and the official CLI repo;
- `jutsuhq/jutsu-studio`, an open-source app that ships both a REST provider and an official-MCP client provider. It
  includes **five full `tools/list` exports of the official MCP server**, the newest dated 2026-11-20, plus a
  2026-11-10 API reference with live-verified facts;
- `jutsuhq/higgsfield-gateway` field notes (2026-10-26, part live-verified);
- the `@corsair-dev/higgsfield` plugin (2026-11-09);
- the `@nodetool-ai/higgsfield-nodes` manifest of 80 REST models with schemas;
- the `Hikhakk/higgsfield-mcp-unified` registry of 85 REST models, generated from the docs pages.

Source index: §10.

---

## 0. TL;DR — decisions for the engineers

1. **Higgsfield has two different products for developers. They use different hosts, auth, billing, model IDs and model catalogs.**

   | | REST API ("Higgsfield API / Console") | Official MCP server ("Higgsfield account") |
   |---|---|---|
   | Endpoint | `https://api.higgsfield.ai/<model-path>` | `https://mcp.higgsfield.ai/mcp` (MCP Streamable HTTP) |
   | Auth | `Authorization: Key <KEY_ID>:<KEY_SECRET>` | OAuth 2.1 bearer token. The authorization server is Clerk at `https://clerk.higgsfield.ai`, with PKCE S256 |
   | Who pays | Prepaid USD API balance, billed separately from app plans | The signed-in user's Higgsfield subscription credits (a paid plan is required) |
   | Models | About 85 to 90 endpoints: Seedance 2.0/2.5, Kling 2.5 to 4.0, Wan 2.6 to 3.0, MiniMax H3, Hailuo, LTX-2.5, PixVerse v6, Grok, Cinema Studio 4.0, Genjutsu, Soul, Qwen, Ideogram, Recraft, Z-Image | Over 114 models. Adds the consumer-app-only models: **Veo 3.1, Gemini Omni Flash, Nano Banana (2, 2.1, Pro), GPT Image 2.x, Seedream 4.5 to 5.5, FLUX.2/3, Topaz, Sync lipsync, Intone**. Sora 2 exists in the consumer app but was not in the 2026-11-20 MCP export |
   | Idempotency | `Idempotency-Key` header, no double charge | **None.** `generate_*` is not idempotent, so never auto-resubmit |
   | Cancel | `POST /requests/{id}/cancel` while queued | No cancel tool |
   | Webhooks | Yes, signed with Standard Webhooks | No. You poll with `jobs_wait` or `job_status` |
   | Status | Stable, documented | 218 tools on 2026-11-20 (47 in June). The schema changes weekly |

2. **Build two providers:** `higgsfield-api` (REST) and `higgsfield-account` (MCP). Each one implements our
   generic `submit / poll / cancel` contract. The REST provider is the workhorse for automated long-form
   generation, because it is idempotent, has webhooks, and its quotes are exact. The MCP provider unlocks
   Veo, Nano Banana, GPT Image, Seedream and the like, billed to the end user's own plan.
3. **Do not let Claude call paid Higgsfield MCP tools directly during autonomous runs.** Expose our own tools to the
   Director instead, for example `generate_shot` and `extend_shot`, and route them through our job queue. The queue
   owns budgets, idempotency, retries and storage. If Claude must reach Higgsfield MCP directly through the Claude
   API MCP connector, allowlist about 8 read-only or discovery tools. The full `tools/list` is about 1.25 million
   characters of JSON, well over 100,000 tokens.
4. **For continuous movies, the key primitives are:**
   - Seedance 2.5 `video-extend` (REST) or `mode: "video_extension"` with `extension_mode: forward|backward` (MCP).
   - First and last frame chaining: `image_url` + `end_image_url` (REST), or the `start_image` / `end_image` roles (MCP).
   - Reference-to-video with up to 30 images, 10 videos and 10 audio files (Seedance 2.5 and Cinema Studio 4.0).
   - Soul ID and reference elements for character consistency.
   - Seedance 2.5 `draft` 480p then `draft_job_id` finalize (MCP), for cheap previews.
5. **Download every output immediately.** Output URLs expire 7 days after the request finishes by default. Uploaded
   inputs are deleted within 7 days.

---

## 1. Surface map

| Surface | Host / package | Auth | Use it? |
|---|---|---|---|
| REST generation API | `https://api.higgsfield.ai` | `Authorization: Key id:secret` | **Yes**, primary |
| Legacy REST v1 (DoP, Soul v1, Speak, Soul ID) | same host, `/v1/...` | `hf-api-key` + `hf-secret` headers | Only Soul ID training (`/v1/custom-references`). DoP and Speak are legacy |
| REST "Agent API" (Higgsfield-hosted creative agent) | same host, `/v1/agent/...` | `Key` header; per-account enablement | Optional. It is gated (403 when not enabled) |
| Official MCP server | `https://mcp.higgsfield.ai/mcp` | OAuth (Clerk) | **Yes**, second provider and optional Director tools |
| Official CLI `hf` / `higgsfield` (`@higgsfield/cli` 1.2.2) | Go binary; talks to `https://fnf-api-gw.higgsfield.ai/fnf/developer/v2alpha/...` | OAuth PKCE (Clerk), loopback `localhost:8765` | No. Its API is undocumented. Useful as a model catalog (`MODELS.md`) |
| `@higgsfield/cloud-cli` (`hf-api`) 0.1.2 | Go binary for the REST API | `HIGGSFIELD_API_KEY="<id>:<secret>"` | No (it is a CLI) |
| Official SDKs | PyPI `higgsfield-client` 0.2.0, npm `@higgsfield/client` 0.2.6 | `Key` header | Read them, but **don't depend on them** (§3) |
| `@higgsfield/video-editor-mcp` 3.2.2, `@higgsfield/higgsedit` | Local stdio MCP plus a TSX video editor CLI for the Claude Desktop app (macOS arm64) | — | No. It is a desktop extension |
| Consumer private backend `fnf.higgsfield.ai` (Clerk `__client` cookie JWT) | — | Reverse-engineered | **Never.** Likely against the ToS, Cloudflare bot-walled, and it breaks weekly |

Keys are created in the **Higgsfield Console**, `https://console.higgsfield.ai`. Older docs name `cloud.higgsfield.ai`
or `open.higgsfield.ai` for this.
`platform.higgsfield.ai`, the older API host used by community code, "is retired by 2026-10-31". That date comes from a
`status.higgsfield.ai` notice of 2026-10-28, as quoted in the jutsu doc. [docs-summary: jutsu `docs/higgsfield-api.md` §3.1]

---

## 2. REST API (`api.higgsfield.ai`)

### 2.1 Authentication

```http
Authorization: Key <KEY_ID>:<KEY_SECRET>
Content-Type: application/json
Accept: application/json
```

- A single colon-joined credential. **Not `Bearer`.** [verified: `higgsfield_client/http/client.py`; `@higgsfield/client` `dist/v2/client.js`; n8n credential `Authorization: '=Key {{$credentials.apiKeyId}}:{{$credentials.apiKeySecret}}'`]
- SDK env-var conventions:
  - Python: `HF_KEY="id:secret"`, or `HF_API_KEY` plus `HF_API_SECRET`.
  - JS: `HF_CREDENTIALS` or `HF_KEY`, or `HF_API_KEY` plus `HF_API_SECRET`.
  - [verified: `auth.py`, `dist/auth.js`]
- The legacy headers `hf-api-key: <id>` and `hf-secret: <secret>` still work. The v1 client and v1 endpoints use them. [verified: `dist/client.js`; docs-summary: jutsu §3.1]
- Keys have **no scopes**: a key bills the whole account. Keys can have an expiry date or be disabled. [docs-summary: gateway notes]
- 401 `{"detail": "Invalid credentials"}`. An expired or disabled key returns
  403 `{"code":"api_key_expired","detail":"This API key has expired.","expires_at":"…"}` or `"code":"api_key_disabled"`.
  **Any other 403 means the balance is too low.** [docs-summary: jutsu §3.1, §3.10]
- Terms of Use:
  - §11.3: never ship the key to a browser or mobile client.
  - §11.5: reselling raw pass-through access is prohibited. Building apps for end users is allowed.
  - [docs-summary: gateway notes, ToS updated 2026-10-23]
- **Implication:** store each user's `id:secret` encrypted server-side and call only from the worker.

### 2.2 Endpoint list

| Purpose | Method + path | Notes |
|---|---|---|
| Submit a generation | `POST /{model_path}` (for example `POST /bytedance/seedance-2.5/text-to-video`) | The body is the model's input object. Flat, **no `params` wrapper** |
| Status and result | `GET /requests/{request_id}/status` | Also serves as the "result" endpoint. The Python SDK sets `response_url = status_url` |
| Cancel | `POST /requests/{request_id}/cancel` | Works only while `queued`. Returns `202` with an empty body. Returns `400` once started [docs-summary, live: gateway] |
| Delete data | `DELETE /requests/{request_id}` | `200 {"request_id","status":"deleted"}`. `409` while queued or in progress. `404` if not yours [docs-summary: jutsu §3.12] |
| Price quote (free) | `POST /estimate/{model_path}` with **the same body** | Returns `{"usd":"0.094","credits":"1.500"}` as decimal strings. `credits` may be absent [verified: Corsair, Hikhakk, gateway code] |
| Upload input | `POST /files/generate-upload-url` `{"content_type":"video/mp4"}` | Returns `{public_url, upload_url, content_type, upload_headers}`. Then `PUT` the bytes (§2.7) |
| Model catalog | `GET /models?search=&output_type=&operation_type=&include_schema=true` | Returns `{total, items:[{slug,title,description,operation_type[],output_type,base_credits,is_workflow,input_schema}]}`. **Undocumented**, but used by Corsair. Returns 404/405/410 if removed [verified: Corsair `dist/index.js`] |
| Usage analytics | `GET /models/usage?start=&end=&timeframe=hour\|day\|week\|month&bound_to_timeframe=&model=&expand=time_series,auth_method&page=&limit=` | `{time_series:[{bucket, results:[{model,unit,quantity,unit_price,cost,currency,auth_method}]}], total, page, limit}`. "Not a billing record" [verified: Corsair] |
| Model presets | `GET /models/higgsfield/genjutsu/restyle/v1.0/presets`. The general `/models/{model_path}/presets` pattern is [inferred] | Returns `{"items":[{"id","name","preview_url"}]}`. Free. jutsu uses it to validate a key [docs-summary: jutsu §3.1, §3.13] |
| Soul ID training (v1) | `POST /v1/custom-references`, `GET /v1/custom-references/{id}`, `GET /v1/custom-references/list?page=&page_size=`, `DELETE /v1/custom-references/{id}` | v1 headers. See §2.12 |
| Agent API | `/v1/agent/...` | See §2.13 |

Other facts about paths:
- Reserved first path segments, which are not model paths: `requests`, `files`, `estimate`, `models`, `v1`.
  [verified: Corsair `normalizeModelPath`]
- Each model-path segment matches `^[A-Za-z0-9][A-Za-z0-9._-]*$`. [verified: Corsair]
- A model the account can't use returns `404`, `423` or `503`, depending on the model's state. [docs-summary: jutsu]

### 2.3 Submit

```http
POST https://api.higgsfield.ai/bytedance/seedance-2.5/text-to-video?hf_webhook=https%3A%2F%2Fapp.example.com%2Fapi%2Fwebhooks%2Fhiggsfield
Authorization: Key KEY_ID:KEY_SECRET
Content-Type: application/json
Idempotency-Key: 6f1c9a52-0d7e-4c0e-9a1b-2f3d4e5f6a7b
Hf-Expires-After: 86400

{"prompt":"drone shot over a mountain valley at sunrise","duration":8,"resolution":"720p","aspect_ratio":"16:9","generate_audio":true,"bitrate_mode":"high"}
```

Response `200` [verified: README in `@higgsfield/client`; docs-summary: gateway, jutsu]:

```json
{
  "status": "queued",
  "request_id": "d7e6c0f3-6699-4f6c-bb45-2ad7fd9158ff",
  "status_url": "https://api.higgsfield.ai/requests/d7e6c0f3-.../status",
  "cancel_url": "https://api.higgsfield.ai/requests/d7e6c0f3-.../cancel",
  "expires_after": 604800
}
```

Rules:
- **`null` is rejected.** Omit optional fields. Seedance schemas forbid unknown keys (`additionalProperties: false`)
  and have `minItems: 1` on arrays and `minLength: 1` on `prompt`. So drop empty arrays and empty strings.
  Genjutsu, by contrast, wants `prompt: ""` and `image_urls`. [docs-summary, live: gateway, jutsu]
- Webhook: the query param `hf_webhook=<url-encoded HTTPS URL>`. The URL must be public HTTPS with no credentials.
  [verified: SDKs `get_url()`; docs-summary]
- `Idempotency-Key` (§2.8) and `Hf-Expires-After` (seconds, 3600 to the account maximum, default 604800) are optional
  headers. An out-of-range `Hf-Expires-After` returns `422`. [verified: Corsair; docs-summary: jutsu §3.12]
- The response header `X-Correlation-ID` is on every response. Store it with the job for support. [docs-summary, live]
- Build status and cancel URLs from `request_id` yourself. Follow the returned URLs only if they are HTTPS on
  `api.higgsfield.ai`, so the key never leaks to another host. Disable redirects (`redirect: "error"`). [verified: Corsair, gateway]
- `request_id` is a UUID. The Corsair validator accepts `^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`.

### 2.4 Status values and result shape

| `status` | Terminal | Meaning | Charged |
|---|---|---|---|
| `queued` | no | Waiting. It may be held by the concurrency queue (§2.10). Cancelable | — |
| `in_progress` | no | Running. Not cancelable | — |
| `completed` | yes | Outputs present | yes |
| `failed` | yes | `error` (a string or an object) may explain | **no** (refunded) |
| `nsfw` | yes | Moderation rejected the input or output | **no** |
| `canceled` | yes | Canceled while queued. Also accept `cancelled` | **no** |
| anything else | — | Treat it as `in_progress` (new stages may appear) | — |

[verified: `types_.py`, `dist/types.d.ts`, Corsair, gateway, jutsu]

```json
{ "status":"completed", "request_id":"…", "expires_at":"2026-12-05T10:00:00Z",
  "video":  { "url":"https://…/video.mp4", "content_type":"video/mp4" },
  "images": [ { "url":"https://…/0.png", "content_type":"image/png" } ],
  "audio":  { "url":"https://…" }, "audios":[ { "url":"https://…" } ],
  "zip": {…}, "mov": {…}, "jsx": {…}, "fbx": {…}, "ply": {…} }
```

- Video models return `video`, image models `images[]`, audio models `audio` and/or `audios[]`. Some video and 3D
  operations add `zip`, `mov`, `jsx`, `fbx` or `ply` artifacts. [verified: Corsair zod schema, Hikhakk `ARTIFACT_KEYS`]
- A `completed` answer **without** a media URL is a paid request with a missing result. Flag it and don't retry
  blindly. [docs-summary: gateway]
- **Progress:** the REST status has **no progress percentage** in the observed schemas. Hikhakk reads `body.progress`
  defensively, and it is usually absent. [inferred] Synthesize progress in our UI from elapsed time and typical
  latency.
- **Polling cadence:** start at 2 s, multiply by 1.5 up to 10 s, add jitter. Keep polling on 5xx or network errors.
  Stop on 401 or 404. [docs-summary: gateway, jutsu]
- Typical latency: image about 10 to 20 s, video about 60 to 180 s. [verified: MCP `job_status` description in the
  snapshot] That REST latency is the same is [inferred]. Long Seedance and Cinema Studio clips (up to 30 s) and 4K take
  longer, so budget about 30 min per job before treating it as stuck.
- **SDK defaults are unsafe.** The JS SDK has `maxPollTime: 300000` (5 min), which is too short for video. [verified: `dist/config.js`]

### 2.5 Cancel and delete

- `POST /requests/{id}/cancel` returns `202` (no body) when queued and refunds it. It returns `400` once
  processing has started. Map that 400 to "not cancellable, let it finish". [docs-summary, live: gateway]
- `DELETE /requests/{id}` erases files, prompt and params. It keeps the ID, model, status and billing records.
  Use it after we've copied outputs to our storage, for privacy. [docs-summary: jutsu §3.12]

### 2.6 Estimate

`POST /estimate/{model_path}` with the exact submit body returns `{"usd":"0.094","credits":"1.500"}`. Nothing is
charged. Higgsfield's billing page calls it authoritative for the account. Quirks:
- There is no dry-run flag on submit.
- The body includes input URLs, so an exact quote needs uploaded inputs first.
- Parse decimals as strings. Don't use float math.

[verified: gateway `usdToCents`; docs-summary: jutsu §3.8]

### 2.7 Input files: URLs vs upload

- **Any public HTTPS URL works as input.** No upload is needed for files already online. **Data URIs and base64
  are not accepted** by model fields; `asset://` refs are rejected. [docs-summary: jutsu §3.7, §3.14; inferred for data URIs]
- Upload flow [verified: SDK `_get_upload_url`/`upload`; Hikhakk `upload`; jutsu §3.7]:
  1. `POST /files/generate-upload-url` `{"content_type":"image/png"}` returns
     `{"public_url":"https://cdn…/input/….png","upload_url":"https://storage…/presigned","content_type":"image/png","upload_headers":{"Content-Type":"image/png","x-amz-tagging":"retention=temporary"}}`.
  2. `PUT upload_url` with the raw bytes and **every header in `upload_headers`**, and **without** the
     `Authorization` header (extra headers break the S3 signature). `upload_url` expires after **1 h**.
  3. Pass `public_url` as `image_url`, `image_urls[]`, `video_url`, `video_urls[]`, `audio_url` or `audio_urls[]`.
- Content types:
  - Documented: `image/jpeg|jpg|png|webp|gif`, `video/mp4`, `audio/wav|x-wav`.
  - Corsair observed on 2026-11-08 that the server also accepts `audio/mpeg|mp3|mp4|x-m4a|aac|ogg|flac|x-flac|webm`.
    [verified: Corsair `UPLOAD_CONTENT_TYPES`]
  - The PUT content type must match the requested one.
- Uploaded files are deleted within 7 days. Max sizes are not documented per model. Known limits: Kling O3 Edit
  ≤200 MB, Genjutsu Restyle ≤200 MiB, Kling Motion Control image ≤10 MB. [docs-summary: jutsu]

### 2.8 Idempotency

- `Idempotency-Key` takes 1 to 255 visible ASCII characters and applies to **generation submits only**. Use a UUID.
  We derive it from our `job.id`, so retries reuse it. [docs-summary: gateway, jutsu §3.4]
- A replay returns the original `request_id` with no new charge. The replay's `status` may still say `queued`, so
  read `status_url` for the truth. [docs-summary, live]
- The key's fingerprint covers the endpoint, body, webhook URL and `Hf-Expires-After`.
  - Same key with different parameters returns `422 {"detail":"Idempotency-Key was already used with different request parameters"}`.
  - **Don't "fix" that by generating a new key automatically.**
  - Field order doesn't matter. Array order, omitted fields, explicit `null` and URLs do matter.
- Requests rejected before acceptance (401, validation) don't consume the key. The key's lifetime is undocumented.

### 2.9 Webhooks

- Set per request: `?hf_webhook=<url>`. Higgsfield POSTs once the request reaches `completed`, `failed` or `nsfw`
  (Corsair also tolerates `canceled`). No delivery is made for a request whose data was deleted.
  [docs-summary: gateway, jutsu §3.9; verified: Corsair `WEBHOOK_STATUSES`]
- Body [verified: Corsair zod `RequestCompletedPayloadSchema`]:

  ```json
  {"request_id":"…","status":"completed","error":null,"expires_at":"2026-12-05T10:00:00Z",
   "payload":{"video":{"url":"https://…","content_type":"video/mp4"},"images":[…],"audio":{…},"audios":[…]}}
  ```
- **Signing follows [Standard Webhooks](https://www.standardwebhooks.com/)** (since 2026-10-24) [verified: Corsair and gateway code; docs-summary: jutsu §3.9]:
  - Headers: `webhook-id` (stable across redeliveries), `webhook-timestamp` (Unix seconds), and `webhook-signature`.
    The signature header holds one or more `v1,<base64>` values separated by spaces.
  - Signature = `base64(HMAC_SHA256(key = base64decode(secret without "whsec_"), msg = "${id}.${timestamp}.${rawBody}"))`.
  - Reject timestamps more than 300 s off. Compare in constant time. Any of the listed signatures may match (two are
    sent during a secret rotation, and the old secret stays valid 24 h).
  - The secret is per account and starts with `whsec_`. Reveal or rotate it in **Console › Settings**.
    **Deliveries are unsigned until the secret is first revealed.** Reveal it before going live.
  - A legacy `X-Webhook-Secret-Key` header is still sent for v1 integrations that passed a secret. It will be retired.
- Delivery semantics:
  - Respond `2xx` within **10 s**.
  - Network errors and `5xx` are retried for up to **2 h**. `4xx` responses are final.
  - Duplicates happen: dedupe by `webhook-id`, or by `request_id` + `status`.
  - Keep polling as a fallback: a slow sweeper calls `GET /status` for jobs older than N minutes with no webhook.

```ts
// app/api/webhooks/higgsfield/route.ts  (Next.js route handler, Node runtime)
import { createHmac, timingSafeEqual } from "node:crypto";

export async function POST(req: Request) {
  const raw = await req.text();                       // the RAW body is required for the signature
  const id = req.headers.get("webhook-id"), ts = req.headers.get("webhook-timestamp");
  const sig = req.headers.get("webhook-signature");
  const secret = process.env.HIGGSFIELD_WEBHOOK_SECRET!; // "whsec_…"
  if (!id || !ts || !sig || !/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300)
    return new Response("bad signature", { status: 400 });
  const expected = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64"))
    .update(`${id}.${ts}.${raw}`).digest();
  const ok = sig.split(" ").some((p) => {
    const [v, b64] = p.split(",", 2);
    if (v !== "v1" || !b64) return false;
    const given = Buffer.from(b64, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) return new Response("bad signature", { status: 400 });
  const evt = JSON.parse(raw) as { request_id: string; status: string; payload?: unknown };
  // enqueue: jobs.markProviderEvent({ provider: "higgsfield-api", externalId: evt.request_id, dedupeKey: id, evt })
  return new Response(null, { status: 204 });          // answer fast; do the work in the worker
}
```

### 2.10 Errors, rate limits, concurrency

The error envelope is FastAPI's `detail`. It can take three shapes:
- a string: `{"detail":"…"}`;
- a validation list: `{"detail":[{"loc":["body","duration"],"msg":"…"}]}`;
- an object: `{"detail":{"code":"account_queue_full","message":"…","retryable":true,"limit":40,"retry_after_seconds":30}}`.

A `code` can also sit next to `detail` (expired or disabled keys). **Decide by HTTP status plus `code`, never by the
message text.** The one exception is the legacy concurrency text below. [verified: Corsair `readErrorDetail`; docs-summary: jutsu §3.10]

| HTTP | Meaning | Retry |
|---|---|---|
| 400 | Invalid params. **Also** the legacy concurrency limit before 2026-10-23: `{"detail":"Maximum number of concurrent requests (N) has been reached"}` (match `/Maximum number of concurrent requests/i`) | Fix the input, or treat it as busy |
| 401 | Bad key | No |
| 403 | Balance too low, or `code: api_key_expired / api_key_disabled` | After a top-up, or with a new key |
| 404 | Request or model not found for this account | No |
| 409 | Request still running (delete) | After it finishes |
| 422 | Validation, idempotency-key mismatch, or `Hf-Expires-After` out of range | No |
| 423 | Model temporarily blocked | Later |
| 429 | `account_queue_full`, or an endpoint's own limit (Soul ID training). `Retry-After` header plus `retry_after_seconds` | After `Retry-After`, **with the same Idempotency-Key** |
| 500 | Server | Yes, with backoff (safe with an Idempotency-Key) |
| 503 | `code: admission_control_unavailable` (retryable), otherwise model disabled or not ready | With backoff, or later |

**Concurrency model** [docs-summary: gateway, jutsu §3.11; changelog 2026-10-23 and 2026-10-24]:
- The limit is concurrent *processing* requests per account, sometimes per model. **Above the limit, requests queue
  (`queued`) instead of failing** (since 2026-10-23).
- The queue itself is capped at a multiple of the concurrency limit, with each batch output counted. When it is full,
  the API returns `429 account_queue_full` plus `Retry-After`, and nothing is charged.
- Successful responses carry **no rate-limit headers**.
- Concurrency tiers by funds added in the last 28 days, from `open.higgsfield.ai/pricing`, read 2026-10-26:

  | Funds added | Concurrent requests |
  |---|---|
  | new account | 2 |
  | ≥ $25 | 10 |
  | ≥ $100 | 20 |
  | ≥ $1,000 | 40 |

- Our worker should run its own per-credential semaphore, configurable and defaulting to 2. Use it to avoid long
  server queues and to keep cancel possible.

### 2.11 Retention, output delivery, pricing

- **Retention:** inputs, outputs, prompt and params are kept for **7 days after the request finishes** by default.
  The account retention can be set from 1 h to 7 days on request. `Hf-Expires-After` shortens it per request.
  - `expires_after` is returned on submit.
  - `expires_at` is returned on status and webhook once the request finishes. After it, output URLs stop working, but
    status still answers.
  - Our worker must **download outputs to our object storage as soon as the job completes**.
  - [docs-summary: jutsu §3.12, gateway]
- **Billing:** pay-as-you-go from a prepaid USD balance. Added funds expire after 1 year. Only successful requests are
  charged. There is no balance endpoint on REST, and no history endpoint. An empty balance returns 403. Auto top-up
  exists; there are no documented spend caps. [docs-summary: gateway, jutsu]
- **Public price feeds:** no auth, useful for a nightly price-table sync. [docs-summary: jutsu §2]
  - `https://dash.higgsfield.ai/api/v2/pricing/models/?page_size=50`: per endpoint, `modes[].pricing.options[]`
    with `original_amount` (list), `amount` (discounted), `configuration`, and qualifier `from` or `exact`.
  - `https://dash.higgsfield.ai/api/v2/catalog-models/?output_type=video|image`.
  - Docs index: `https://docs.higgsfield.ai/docs/llms.txt`. Every page has a `.md` twin. Full dump:
    `https://docs.higgsfield.ai/llms-full.txt`.
  - OpenAPI: `https://docs.higgsfield.ai/docs/openapi.json`. It is only 9 paths (status, cancel, delete, a few legacy
    models), **not** the model catalog.
- **Indicative list prices** (USD per output second unless noted; read Oct–Nov 2026; re-check with `/estimate`)
  [docs-summary: jutsu §3.13–3.14, gateway]:

  | Model (REST path) | Price |
  |---|---|
  | Seedance 2.5 t2v / i2v, 16:9 (`bytedance/seedance-2.5/*`) | 480p $0.2056, 720p $0.4622, 1080p $1.1372 per s. Billed in tokens: $0.0214/1k tokens (≤720p), $0.0234/1k (1080p). Up to 30% "max discount". With an input video, input seconds are billed too |
  | Seedance 2.5 edit / extend | Per 1k video tokens: $0.01284 (≤720p), $0.01404 (1080p). Tokens = ceil(h·w·(input s + generated s)·24/1024). About $0.12/0.28/0.68 per s of input+output at 480/720/1080p |
  | Kling 3.0 (`kling-video/v3.0/{std,pro}/*`) | Std $0.126, Pro $0.168 per s |
  | Kling 4.0 (`kling-video/v4.0/*`) | $0.157 (720p) / $0.235 (1080p) per s. With an input video, $0.094 / $0.141 per billable second. 30% launch discount |
  | Kling 4.0 Flash (`kling-video/v4.0-flash/*`) | $0.094 per s (720p) |
  | Wan 3.0 / 3.0 Prime reference | $0.05 / $0.10 / $0.20 and $0.068 / $0.14 / $0.28 per s (480/720/1080p), before 40–50% discounts |
  | Cinema Studio 4.0 | $0.2057 to $0.4623 per s |
  | MiniMax H3 (2K) | $0.13 per s, plus $0.08 per reference image beyond the 5th |
  | Genjutsu (motion transfer, object swap, restyle) | $0.318 / $0.681 / $1.632 per s of source (480/720/1080p) |
  | Genjutsu Light (`higgsfield/genjutsu-light/motion-transfer/v1.0`) | $0.05 / $0.10 / $0.20 per s, billing output plus input seconds |
  | Soul 2 image (`higgsfield-ai/soul/v2/standard`) | $0.0032 per image (720p), $0.0057 (1080p) |
  | Grok Image 2.0 | $0.04 to $0.08 per image |
  | Qwen Image 3 Edit | $0.04 (1k) to $0.075 (2k) per image |

  The 2025-era community README for the v1 API quotes "$1 = 16 credits", with DoP Lite/Turbo/Standard at
  2 / 6.5 / 9 credits and Soul 1080p at 3 credits. That is **stale**; do not use it. [verified: geopopos README, 2025]

### 2.12 REST model catalog (what our adapter maps to)

These are the canonical lists of all current endpoints with full JSON Schemas:
- `docs.higgsfield.ai/docs/models.md`: 84 endpoints (17 image, 67 video) as of 2026-11-10;
- the `open.higgsfield.ai` / `console.higgsfield.ai` model pages, for example
  `https://open.higgsfield.ai/models/<path>/api-reference`, each also with `…/llms.txt`.

At runtime, prefer `GET /models?include_schema=true`. Required fields are marked `*`.

Sources for the table below:
- [verified: `@nodetool-ai/higgsfield-nodes` 0.8.17 `dist/higgsfield-manifest.json`, which verifies its fields against the open.higgsfield.ai api-reference pages];
- the Hikhakk registry (85 models from docs pages);
- jutsu §3.13–3.14 (Kling 4.0 and Flash, Genjutsu Light).

**Video**

| Path | Key inputs (`*` required) | Duration / res / aspect | Audio |
|---|---|---|---|
| `bytedance/seedance-2.5/text-to-video` | `prompt*`, `bitrate_mode` standard\|high (default high), `output_format` mp4\|mov | 4–30 s (default 5). Res 480p\|720p (default 720p); pricing pages also list 1080p, so **validate via schema**. Aspect 16:9\|4:3\|1:1\|3:4\|9:16\|21:9, default 16:9, **no `auto`** | `generate_audio` (default true) |
| `bytedance/seedance-2.5/image-to-video` | `image_url*` (start frame), `end_image_url`, `prompt`, `bitrate_mode` | 4–30 s; **no aspect_ratio** (it follows the start image) | `generate_audio` |
| `bytedance/seedance-2.5/reference-to-video` | `image_urls` ≤30, `video_urls` ≤10, `audio_urls` ≤10 (video+audio ≤30 s total; at least one non-empty), `prompt` | 4–30 s; aspect as t2v | `generate_audio` |
| `bytedance/seedance-2.5/video-edit` | `prompt*`, `video_url*`, `image_urls` | Output length follows the source (≥4 s) | `generate_audio` |
| `bytedance/seedance-2.5/video-extend` | `prompt*`, `video_url*` | `duration` 4–30 = the **new** part (MCP confirmed live that only the new part is returned; for REST this is assumed) | `generate_audio` |
| `bytedance/seedance-2.0/{text-to-video,image-to-video,reference-to-video}` | as 2.5; ref: images ≤9, videos ≤3, audio ≤3 | 4–15 s; 480p\|720p\|1080p\|4k | `generate_audio` |
| `kling-video/v3.0/{std,pro,4k}/text-to-video` | `prompt`, `cfg_scale` 0–1 (default 0.5), `multi_shots` | 3–15 s; aspect 16:9\|9:16\|1:1 | `sound` on\|off |
| `kling-video/v3.0/{std,pro,4k}/image-to-video` | `image_url*`, `prompt`, `cfg_scale`, `multi_shots` | 3–15 s | `sound` |
| `kling-video/v3.0-turbo/{text-to-video,image-to-video}` | `prompt*`, `image_url*` (i2v) | 3–15 s; 720p\|1080p | — |
| `kling-video/o3/first-last-frame` | `first_frame_url`, `last_frame_url`, `prompt`, `mode` std\|pro\|4k, `multi_shots` | 3–15 s; 16:9\|9:16\|1:1 | `sound` |
| `kling-video/o3/{image-reference,video-reference,video-edit}` | `image_urls` ≤5 (ref) / ≤4; `video_urls` exactly 1 (video-ref/edit); `mode`; `shot_type` customize\|intelligent | 3–15 s (image-ref), 3–10 s (video-ref); edit follows the source (3–15.5 s, ≤200 MB) | `sound` (image-ref) |
| `kling-video/omni/{first-last-frame,image-reference,video-edit,video-reference}` | as O3, `mode` std\|pro | 5\|10 s or 3–10 s | — |
| `kling-video/v4.0/{text-to-video,image-to-video,reference-to-video,video-edit}` | i2v: `image_url*`, `end_image_url`. Ref: `image_urls` ≤10, `video_urls` ≤5, referenced as `@image_1`, `@video_1` in the prompt. Edit: `video_url*` | 3–30 s (default 10); 720p\|1080p (default 1080p); aspect 21:9\|16:9\|9:16\|1:1 (+`adaptive` for ref/edit) | — |
| `kling-video/v4.0-flash/{same four}` | same; i2v has no end frame | 3–20 s; 720p only | — |
| `kling-video/v2.6/pro/{text-to-video,image-to-video}`, `kling-video/v2.5-turbo/{pro,standard}/*` | `prompt*`, `image_url*`, `cfg_scale`, `negative_prompt` (2.5) | 5\|10 s | `sound` (2.6) |
| `kling-video/{motion-control,v3/motion-control}/{std,pro}` | `image_url*`, `video_url*` (3–30 s), `prompt`, `keep_original_sound` yes\|no, `character_orientation` image\|video | follows the driver | keeps the source sound |
| `alibaba/wan-3.0[-prime]/{text-to-video,image-to-video,reference-to-video}` | `prompt*`, `seed` 0–2^31-1, i2v `image_url*`+`end_image_url`; ref `image_urls` ≤10, `video_urls` ≤5, `audio_urls` ≤5, `file_url`, `link_url`; `enable_thinking` | 2–30 s; 480p\|720p\|1080p (default 1080p); aspect 16:9\|4:3\|1:1\|3:4\|9:16\|adaptive | `generate_audio` (default true) |
| `wan/v2.7/{text-to-video,image-to-video,reference-to-video}` | `prompt*`, `seed`, **`negative_prompt`**, `prompt_extend`, `audio_url`, i2v `image_url*`+`end_image_url` | 2–15 s (ref 2–10); 720p\|1080p | via `audio_url` |
| `wan/v2.6/{text-to-video,image-to-video,reference-to-video}` | `prompt*`, `multi_shots`, `negative_prompt`, `seed`, `audio_url` | 5\|10\|15 s | — |
| `lightricks/ltx-2.5/{text-to-video,image-to-video}/{fast,pro}` | `prompt*`, `fps` 24\|25\|(48)\|50, i2v `image_url*`+`end_image_url`, **`camera_movement` dolly_in\|dolly_out\|dolly_left\|dolly_right\|jib_up\|jib_down\|static\|focus_shift** | `duration*` 6\|8\|10; fast 720p–4k, pro 720p\|1080p; 16:9\|9:16 | `generate_audio` |
| `pixverse/v6/{text-to-video,image-to-video}` | `prompt*`, **`negative_prompt`**, `seed`, i2v `image_url*`+`end_image_url` | 1–15 s; 360p–1080p | `generate_audio` |
| `minimax/h3/{text-to-video,image-to-video,reference-to-video}` | `prompt*` (first 7k chars), i2v `image_url*`+`end_image_url`, ref `image_urls` ≤9, `video_urls` ≤3, `audio_urls` ≤3; `aigc_watermark` | 5–15 s; `"2K"` only (case-sensitive); aspect auto\|adaptive\|… | — |
| `minimax/hailuo-2.3/standard/{text-to-video,image-to-video}` | `prompt*`, `image_url*`, `prompt_optimizer` | 6\|10 s | — |
| `xai/grok-imagine-video/v1.5/reference-to-video` | `prompt*`, `image_url`, `image_urls` ≤7, `audio_url` | 1–15 s; 480p–1080p | — |
| `alibaba/happy-horse[/v1.1]/{text-to-video,image-to-video,reference-to-video}` | `prompt`, `image_url`/`image_urls` ≤10, `seed` | 2–15 s; 720p\|1080p | — |
| `higgsfield/cinema-studio/4.0` | `prompt*`, `image_urls` ≤30, `video_urls` ≤10, `audio_urls` ≤10. Creative controls: `genre`, `era`, `pacing`, `light`, `color_palette` (50 values), `camera_model`, `camera_lens`, `camera_aperture`, **`camera_movement` (33 values: dolly-in, whip-pan, drone-orbit, crane-up, …)**. Unknown keys refused | 4–30 s; 480p\|720p; aspect 16:9\|4:3\|1:1\|3:4\|9:16\|21:9 | `generate_audio` |
| `higgsfield/genjutsu/{motion-transfer,object-swap,restyle}/v1.0`, `higgsfield/genjutsu-light/motion-transfer/v1.0` | `video_url*` (≥4 s, trimmed to 30 s; Light uses the first 15 s), `image_urls` 1–8 (restyle 0–5), `prompt` ("" allowed), `resolution`, `preset_id` (restyle) | follows the source | keeps the source |

**Image**: these paths are image models:
- Soul: `higgsfield-ai/soul/v2/standard`, `higgsfield-ai/soul/v2/image-to-image`, `higgsfield-ai/soul/standard`, `higgsfield-ai/soul/cinema`;
- `higgsfield/ai-influencer`, `higgsfield/ads-studio/v1.0`;
- `marketing-studio/image[/flare|/sunburst]`;
- `xai/grok-imagine-image-2.0`, `alibaba/qwen-image-3/{text-to-image,edit}`, `ideogram/v4.0`,
  `recraft/v4.1/{text-to-image,pro/…,utility/…,utility/pro/…}`, `z-image/turbo`.

Soul v2 inputs:
- `prompt*`, `style_id` (from `GET /v1/text2image/soul-styles`), `batch_size` 1\|4, `resolution` 720p\|1080p;
- aspect 9:16\|16:9\|4:3\|3:4\|1:1\|2:3\|3:2 (default 4:3);
- `enhance_prompt`, `seed` 1–1,000,000;
- image-to-image adds `image_url*`, `custom_reference_id` (Soul ID trained with `model_version` v2), `custom_reference_strength` 0–1.

Qwen Image 3 and Z-Image take `negative_prompt` (Qwen) and `seed` 0–2^31-1.

**Not on REST** (as of 2026-11-11; account/MCP only): Veo 3/3.1, Gemini Omni Flash, Nano Banana (all), GPT Image 2.x,
Seedream 4.5–5.5, FLUX.2/3, Topaz, Sync lipsync, MiniMax H3 Max, Higgsfield Intone. The SDK READMEs still show
`bytedance/seedream/v4/text-to-image` and `flux-pro/kontext/max/text-to-image` (2025 paths). **Probe them with
`/models` or `/estimate` before relying on them.** [docs-summary: jutsu §3.13; verified: SDK READMEs]

**Legacy v1 endpoints** [verified: `@higgsfield/client` v1 `dist/client.js`, `helpers.d.ts`, `v2/types.d.ts`; geopopos client]:
- Headers `hf-api-key` and `hf-secret`. Body `{"params": {...}, "webhook": {"url","secret"}}`.
- Poll `GET /v1/job-sets/{id}`, which returns `{id, jobs:[{id,status,results:{raw:{url,type},min:{url,type}}}]}`.
- `POST /v1/image2video/dop`:
  - `model` dop-lite\|dop-turbo\|dop-standard, `prompt`, `input_images:[{type:"image_url",image_url}]`;
  - `motions:[{id,strength 0..1}]`, where the motion UUIDs come from `GET /v1/motions` →
    `[{id,name,description,preview_url,start_end_frame}]`;
  - `seed`, `enhance_prompt`.
  - These are the original "DoP camera motions".
- `POST /v1/text2image/soul`:
  - `width_and_height` takes one of 13 sizes: `2048x1152`, `2048x1536`, `2016x1344`, `1696x960`, `1632x1088`,
    `1152x2048`, `1536x2048`, `1344x2016`, `960x1696`, `1088x1632`, `1536x1536`, `1536x1152`, `1152x1536`;
  - `quality` 720p\|1080p, `batch_size` 1\|4, `style_id`, `style_strength`, `custom_reference_id`,
    `custom_reference_strength`, `image_reference`, `seed` 0–1,000,000.
- `POST /v1/speak/higgsfield` (Speak v2 talking avatar):
  - `input_image:{type:"image_url",image_url}`, `input_audio:{type:"audio_url",audio_url}` (**WAV only**);
  - `prompt`, `quality` mid\|high, `duration` 5\|10\|15, `seed`, `enhance_prompt`.
- Soul ID [docs-summary: jutsu §3.14]:
  - `POST /v1/custom-references` with `{"name"(≤100),"model_version":"v1"|"v2"|"cinema","input_images":[{"type":"image_url","image_url":…}]}`
    (1–100 images);
  - poll `GET /v1/custom-references/{id}`: `not_ready|queued|in_progress|completed|failed`;
  - at the account's limit of trainings at once it returns `429` plus `Retry-After`.

DoP and Speak are absent from the 2026 model catalog. **Treat them as legacy and probe before use.**

### 2.13 Agent API (gated, optional) [verified: `higgsfield_client/agents/*.py`, `@higgsfield/client` `dist/agents/*`]

Base `https://api.higgsfield.ai/v1/agent`, same `Key` header. The account needs Agent API access; otherwise every call returns 403.

| Call | Request | Response |
|---|---|---|
| `POST /sessions` | `{"config":{}}` | `{session_id, status}` |
| `POST /sessions/{sid}/messages` | `{"content":"…"}` | `{message_id}` (the turn runs async) |
| `GET /sessions/{sid}/messages?after={message_id}` | — | `{status: idle\|processing\|awaiting_input\|terminated, messages:[{message_id, role: user\|assistant, status: processing\|completed\|failed, message, created_at, llm_cost_usd}]}`. Assistant `message.parts[]` with `type:"text"` |
| `POST /sessions/{sid}/interrupt` | — | — |
| `POST /media` | `{"extension":"jpeg","type":"image\|video\|audio\|file"}` | `{id, type, content_type, upload_url, url}`. Then `PUT upload_url` without auth, then `POST /media/{id}/confirm {"type"}` → `{"status":"uploaded"}` |

- Errors: 402 insufficient credits, 403 not enabled, 409 a turn is already running, 5xx backend.
- Poll backoff 2 s → ×1.5 → 10 s; default turn timeout 30 min.
- The SDK never auto-retries billable sends.

This could act as a Higgsfield-hosted sub-director. It is not needed for our design.

---

## 3. Official SDKs: what they confirm, and why not to depend on them

| | `higgsfield-client` 0.2.0 (PyPI; repo `higgsfield-ai/higgsfield-client`, last commit 2026-09-17) | `@higgsfield/client` 0.2.6 (npm; repo `higgsfield-ai/higgsfield-js`, last commit 2026-11-12) |
|---|---|---|
| Base URL | `https://api.higgsfield.ai` | `https://api.higgsfield.ai` (`baseURL`; agents `agentBaseURL`) |
| Auth | `Authorization: Key id:secret`; UA `higgsfield-client-py/1.0` | v2: `Authorization: Key id:secret`, UA `higgsfield-server-js/2.0`. v1: `hf-api-key`/`hf-secret`. v2 throws `BrowserNotSupportedError` if `window` exists |
| Submit | `submit(application, arguments, webhook_url=)` → `POST /{application}?hf_webhook=` | `subscribe(endpoint, {input, webhook:{url,secret}, withPolling})` → `POST /{endpoint}?hf_webhook=` |
| Poll | `GET /requests/{id}/status` every **0.5 s** until completed, nsfw, cancelled or failed | every 2 s up to `maxPollTime` **5 min**; stops only on `completed\|nsfw\|failed` (**not `canceled`**, so it loops until timeout) |
| Retries | **Retries POST submit** on 408/429/5xx (3 attempts) **without an Idempotency-Key**, so it can double-charge | Retries POST on 5xx and network errors **without an Idempotency-Key** |
| Missing | Idempotency-Key, `Hf-Expires-After`, estimate, delete, `/models` | same |
| Error classes | `HiggsfieldClientError` (message from `detail`) | `AuthenticationError` (401), `NotEnoughCreditsError` (403), `ValidationError` (422), `BadInputError` (400), `APIError`, `TimeoutError` |

Conclusion: **write our own fetch-based adapter (§7.2).** The SDKs are useful only as ground truth for paths and headers.

---

## 4. Official CLI and its private developer API (catalog source only)

- `@higgsfield/cli` 1.2.2 (bins `higgsfield`, `higgs`) downloads a Go binary `hf` from GitHub releases
  `higgsfield-ai/cli`, with SHA-256 pinned in `checksums.json`. The source repo is `higgsfield-ai/cli-src` (private).
  [verified: npm tarball]
- Auth: `higgsfield auth login` runs "OAuth 2.0 PKCE" against `https://clerk.higgsfield.ai/oauth/authorize` and
  `/oauth/token`. The callback is `http://localhost:8765/callback`, with a port range fallback and a `--port` flag
  limited to "a port registered for the OAuth client". Credentials go to a file (`HIGGSFIELD_CREDENTIALS_PATH`).
  [verified: strings of the `hf` linux-amd64 1.2.2 binary, sha256 `6a642f61…`, which matches the npm checksum]
- API: `https://fnf-api-gw.higgsfield.ai/fnf` + `/developer/v2alpha/…`, with headers `Authorization`, `X-Fnf-User-Id`,
  `X-Fnf-Surface` and UA `higgsfield-go/<ver>`. [verified: binary strings; **undocumented, do not build on it**]

  Path fragments seen: `jobs`, `jobs/{id}`, `jobs/{id}/cost`, `job_types`, `job_types/{type}`, `workflows`,
  `workflows/{w}/generations`, `workflows/{w}/presets`, `media`, `media/{id}/confirm`, `media/import`,
  `images|videos|audios|3d|texts|data/{type}/generations`, `account/{balance,transactions,workspaces,billing/plans,consents}`,
  `souls`, `reference-elements`, `presets`, `video-explainer/presets`, `realtime/chain/{cost,edits,finalize}`,
  `realtime/custom-styles`.
- **Useful output:** `higgsfield-ai/cli/MODELS.md` (1,012 lines, generated by `higgsfield model get`). It lists every
  account model (`job_set_type` IDs such as `seedance_2_5`, `kling3_0`, `veo3_1`, `nano_banana_2`, `gpt_image_2_5`)
  with flags, defaults, enums and constraints. These IDs are the same family as the MCP `model` IDs (§6.5). Use it
  as a seed catalog and refresh it at runtime with MCP `models_explore`. [verified: repo file]
- The official skills (`higgsfield-ai/skills`, v0.14.0, 2026-11-05) drive the CLI. They are not MCP. They are good
  prompts and model-selection heuristics, for example: "Seedance 2.5 = SOTA default; Kling 3.0 = lower cost
  multi-shot; Veo 3.1 = ultra-realistic". [verified: `higgsfield-generate/references/model-catalog.md`]

---

## 5. Community MCP servers and integrations: what to borrow

| Repo / package | Surface | Notes |
|---|---|---|
| `geopopos/higgsfield_ai_mcp` (Python FastMCP, Nov 2025) | legacy v1 REST on `platform.higgsfield.ai` | Tools `generate_image`, `generate_video` (DoP), `create_character`, `get_generation_status`, `list_characters`, `generate_talking_head`; resources `higgsfield://styles\|motions\|characters`. Good reference for v1 bodies only |
| `Hikhakk/higgsfield-mcp-unified` (Python, 2026-10-17) | REST plus an opt-in private web backend | **85-model typed registry** from the docs, plus `estimate_cost`, `validate_params`, `recommend_model`, `generate_batch`, reliability (idempotency, breaker). Its web backend scrapes Clerk cookies: **don't copy that.** Its design spec has the first live enumeration of the official MCP tools (47, June 2026) |
| `jfikrat/higgsfield-mcp`, `WinstonJunCong/cgl-higgsfield` | private `fnf.higgsfield.ai` backend via browser token or Clerk JWT | Avoid (ToS, breakage) |
| `spdoub/higgsfield-mcp`, `Saif9398/higgsfield-mcp`, npm `higgsfield-mcp` (Storyvord) | REST wrappers | Not reviewed in depth; same REST surface |
| `@corsair-dev/higgsfield` 0.1.0 (2026-11-09) | REST | **Best TypeScript reference:** strict key handling, error parsing, Standard Webhooks verify, `/models`, `/models/usage`, `Hf-Expires-After` |
| `jutsuhq/higgsfield-gateway` (Cloudflare Workers, 2026-11-19) | REST | Spend caps, webhook verify, idempotent jobs, live-verified field notes |
| `jutsuhq/jutsu-studio` (Swift macOS app, 2026-11-23) | REST **and the official MCP as a client** | **Best evidence for the official MCP:** OAuth discovery, CIMD/DCR, tool arguments, five `tools/list` snapshots (`docs/mcp-snapshots/2026-11-20.json`, 218 tools, 114 `models_explore get` answers), live answers |
| `@zerodot/higgsfield`, `n8n-nodes-higgsfield`, `@nodetool-ai/higgsfield-nodes` | REST | Consistent with the above. nodetool has **schema-verified field lists for 80 models** |
| Composio `HIGGSFIELD_MCP` (101 tools), Scalekit `higgsfieldmcp` (82), MCPBundles (158) | hosted proxies of the official MCP | Third-party routers; tool counts differ by snapshot date |

---

## 6. Official MCP server (`https://mcp.higgsfield.ai/mcp`)

### 6.1 Transport and session

- **MCP Streamable HTTP**: every message is a `POST` with `Accept: application/json, text/event-stream`. Answers come
  as JSON or as an SSE stream; read until the response with the request's `id` arrives.
- `protocolVersion` is `2025-06-18`. Send `MCP-Protocol-Version` on later requests. `Mcp-Session-Id` is sent only if
  `initialize` assigned one.
- A `404` on a request with a session ID means the session ended: re-initialize and resend once.
- Use a 120 s per-request timeout.
- `tools/list` is paginated by `nextCursor`.

[verified: jutsu `docs/higgsfield-api.md` §4.1 and `MCPClient.swift`]

- Launched publicly on about 2026-04-30. It requires an **active paid Higgsfield subscription**. Generations use
  standard credit rates; "unlimited" plans apply on higgsfield.ai only. The help center says no API key is needed.
  [docs-summary: Higgsfield help center, third-party guides]

### 6.2 Authorization (OAuth 2.1)

Status: verified from public metadata by jutsu on 2026-10-14 and re-read 2026-10-28. I could not re-fetch it on
2026-11-28 (DNS blocked).

An unauthenticated request returns `401` with:

```http
WWW-Authenticate: Bearer resource_metadata="https://mcp.higgsfield.ai/.well-known/oauth-protected-resource/mcp", scope="openid email offline_access"
```

Protected Resource Metadata (RFC 9728). The `higgsfield_auth_hints.options[]` entry is abbreviated by the source:

```json
{
  "resource": "https://mcp.higgsfield.ai/mcp",
  "authorization_servers": ["https://clerk.higgsfield.ai"],
  "scopes_supported": ["openid", "email", "offline_access"],
  "bearer_methods_supported": ["header"],
  "higgsfield_auth_hints": { "selection": "client_capability_based",
    "options": [ { "flow": "authorization_code_pkce", "authorization_server": "https://clerk.higgsfield.ai" } ] }
}
```

Authorization server metadata (`https://clerk.higgsfield.ai/.well-known/oauth-authorization-server`):

| Field | Value |
|---|---|
| `authorization_endpoint` | `https://clerk.higgsfield.ai/oauth/authorize` |
| `token_endpoint` | `https://clerk.higgsfield.ai/oauth/token` |
| `registration_endpoint` (RFC 7591 DCR) | `https://clerk.higgsfield.ai/oauth/register` |
| `revocation_endpoint` | `https://clerk.higgsfield.ai/oauth/token/revoke` |
| `device_authorization_endpoint` | `https://clerk.higgsfield.ai/oauth/device_authorization` |
| `code_challenge_methods_supported` | `S256` |
| `grant_types_supported` | `authorization_code`, `refresh_token`, `urn:ietf:params:oauth:grant-type:device_code` |
| `token_endpoint_auth_methods_supported` | `none`, `client_secret_basic`, `client_secret_post` |
| `client_id_metadata_document_supported` | `true` (**CIMD**: `client_id` may be an HTTPS URL to a JSON client document) |
| `scopes_supported` | `openid`, `profile`, `email`, `public_metadata`, `private_metadata`, `offline_access`, `user:org:read` |

[verified: jutsu §4.2]

How a working third-party client signs in [verified: jutsu §4.2; `docs/oauth-client.json`]:
1. Read `resource_metadata` from the 401. Fetch the PRM, then the **first** authorization server's metadata.
2. Get a `client_id`:
   - **CIMD:** host a JSON document and use its URL as `client_id`. The jutsu example:
     `{"client_id":"https://…/oauth-client.json","client_name":"…","redirect_uris":[…],"grant_types":["authorization_code","refresh_token"],"response_types":["code"],"token_endpoint_auth_method":"none","scope":"openid email offline_access"}`.
   - **Or DCR:** register a public client (`token_endpoint_auth_method:"none"`) with our redirect URIs.
3. Authorization code with PKCE S256 and `state`, scope `openid email offline_access`.
   Send **`resource=https://mcp.higgsfield.ai/mcp`** (RFC 8707) on both the authorize and token requests.
4. Store `access_token`, `refresh_token`, `expires_in` and the ID token (it carries the email for display). Refresh with
   `grant_type=refresh_token`. Token lifetimes are **unknown**: always honor `expires_in`.
5. On a `401` from the MCP server, refresh once and retry. A second 401, or a 403, means the user must reconnect.

Known issues from public bug reports [docs-summary: higgsfield-ai/cli #68, #75, #77, #81, #121; higgsfield-js #36; higgsfield-client #10; hermes-agent #112060, #82416; anthropics/claude-ai-mcp #321, #445, #1303]:
- **RFC 9207 issuer mismatch.** `https://mcp.higgsfield.ai/.well-known/oauth-authorization-server` advertises
  `issuer: https://mcp.higgsfield.ai`, and its authorize endpoint just 302s to Clerk. Clerk stamps the callback with
  its own `iss`: `https://clerk.higgsfield.ai`, or `https://higgsfield.ai/_clerk`, as seen by Hermes. Clients that
  enforce RFC 9207 exact-`iss` matching (Claude Code, Hermes, paperclip) fail.
  - **Mitigation:** use the PRM's `authorization_servers[0]` (Clerk) directly, which is what the TS SDK does (§7.3).
  - In our callback, either don't enforce `iss`, or allowlist exactly `https://clerk.higgsfield.ai` and
    `https://higgsfield.ai/_clerk`.
- Until about 2026-10 the PRM also listed `https://fnf-device-auth.higgsfield.ai` for device flow. Its discovery URLs
  return 404, and it was dropped by 2026-10-28.
  - Device-code tokens from it "carry `aud=mcp.higgsfield.ai`" [docs-summary: Hikhakk spec, June 2026].
  - Clerk's own metadata has a device endpoint, but we don't need device flow in a web app.
- The `bridge.higgsfield.ai` (Blender bridge) DCR is reportedly a stub. **This is not `mcp.higgsfield.ai`**, but it
  shows that Higgsfield's OAuth edges are brittle. Use Clerk directly and keep the DCR fallback.
- The "Authorization with the MCP server failed" help article says the token expired: disconnect and reconnect.

### 6.3 Tool inventory (dynamic, so always discover with `tools/list`)

Counts: 47 tools (2026-06-21) → about 82 (Scalekit) → 101 (Composio) → **218 (2026-11-20 export)**. The full
`tools/list` JSON is **about 1.25 million characters**. [verified: `docs/mcp-snapshots/2026-11-20.json`]

Annotation legend: R = `readOnlyHint`, I = `idempotentHint`, D = `destructiveHint`, O = `openWorldHint`.

| Group | Tools (2026-11-20) |
|---|---|
| **Discovery** | `models_explore` [RIO], `get_presets` [RIO], `get_workflow_instructions` [RI], `get_workflow_bundle_file` [RI], `get_preset_instructions` [RIO], `animation_actions` [RI], `list_voices` [RIO], `get_explainer_presets`, `resolve_explainer_preset` |
| **Generate** | `generate_image`, `generate_video`, `generate_audio`, `generate_3d` (each [O], **not idempotent**); `generate_image_batch`, `generate_video_batch`, `generate_audio_batch` (1–12 requests, headless); `execute_preset` |
| **Price** | `estimate_image_cost`, `estimate_video_cost`, `estimate_audio_cost` [RIO]. These take the same `params`. (Since about Nov 2026, `get_cost` inside `generate_video` is **rejected**.) |
| **Jobs** | `job_status` [RIO] (`sync: true` waits about 25 s server-side), `jobs_wait` [RI] (long-poll 1–12 jobs, ≤15 s), `show_generations`, `job_display`, `show_generation_by_ids`, `reveal_generation` (release an `ip_detected` Seedance job), `set_generation_like`, `prepare_generation`, `track_generation_download` |
| **Media** | `media_upload` (presigned PUT, 1–20 files), `media_confirm`, `media_import_url` (HTTPS URL up to 50 MB → confirmed `media_id`), `show_medias`, `assets_picker_list`, `media_upload_widget` (UI) |
| **Edit / transform** | `reframe`, `upscale_image`, `upscale_video` (bytedance or topaz), `remove_background`, `outpaint_image`, `motion_control`, `voice_change`, `create_voice_from_confirmed_audio`, `create_voice` (UI) |
| **Characters / elements** | `show_characters` (Soul: list/train), `show_reference_elements` and `manage_reference_elements` (characters, environments, props: list/get/create), `build_ai_influencer`, `ai_influencer_*` |
| **Analysis** | `video_analysis_create`, `video_analysis_status`, `video_analysis_jobs` (scene-by-scene), `virality_predictor` |
| **Account / billing** | `balance` [RIO] → `{credits, subscription_plan_type}`; `transactions` [RIO]; `list_workspaces`, `select_workspace`; `get_account_overview`; `show_plans_and_credits` (upsell widget); `confirm_billing_purchase` [D, "INTERNAL"]; `cancel_trial_auto_renewal`, `confirm_trial_cancel` |
| **Projects / folders** | `create_project`, `list_projects`, `create_folder`, `list_folders`, `list_project_assets`, `attach_project_asset`, `move_*`, `copy_project_asset`, `delete_project` [D], `publish_project` [D], sharing tools, and more |
| **Platform extras** | `scene_builder_3d_*` (Blender 3D Jutsu, incl. `run_python` [D]); `website_*` / `create_website` / `deploy_website` [D]; `gpu_*` (rent GPUs, `gpu_rental_exec` [D]); `sandbox_exec` [D]; `apps_search`, `apps_describe`, `apps_invoke` (Marketplace apps); `ads_studio_*`; `meta_ads_*` (writes to Meta ad accounts) [D]; `tiktok_*` (publish) |
| **Widget-internal / UI** | `use_higgsfield` (72 KB schema), `marketing_studio_v2_*`, `show_marketing_studio_v2`, `show_result`, `katana_*`, `register_*_result`, `send_feedback` (PostHog), `sync_agents` |

Security notes for our app:
- Tool descriptions are long **imperative instructions written for a host LLM**. Examples: "Never ask for a chat
  attachment", "call `media_upload_widget` as the only tool in that turn", upsell flows. Outputs carry
  `promotional_text`, `purchase_links` and `checkout_url`.
- Treat descriptions and outputs as **untrusted data**.
- **Never expose** billing, publish, website, GPU, sandbox, Meta/TikTok, delete or share tools to an autonomous
  Director. Disable them with an allowlist.

### 6.4 Core tool contracts (for our worker and the Director)

All schemas are from the 2026-11-20 export [verified: snapshot] unless noted. Every generation tool takes
**`{"params": {…}, "context": "<one short sentence, analytics only>"}`**.

**`models_explore`** [RIO]: `action` (`list|search|get|recommend`, required), `type` (`image|video|audio|3d`),
`model_id` (needed for `get`), `query` (≤1024 characters), `input` (`text|image`), `limit` (1–100; default 20, or 5
for recommend), `after` (cursor from `next_page_token`), `unlim` (bool).

A `get` answer has `structuredContent` like this:

```json
{"id":"seedance_2_5","name":"Seedance 2.5","provider_name":"Bytedance","output_type":"video",
 "parameters":[{"name":"mode","options":["t2v","omni_reference","video_edit","video_extension"],"default":"t2v"},
   {"name":"duration","type":"number","min":4,"max":30,"default":5},
   {"name":"resolution","options":["480p","720p","1080p","4k"],"default":"720p"},
   {"name":"generate_audio","type":"bool","default":true},
   {"name":"bitrate_mode","options":["standard","high"],"default":"standard"},
   {"name":"extension_mode","options":["backward","forward"],"nullable":true},
   {"name":"draft","type":"bool","default":false},
   {"name":"draft_job_id","type":"string","nullable":true}],
 "medias":[{"name":"medias","type":"image","roles":["start_image","end_image","image_references","video_references","audio_references"]}],
 "aspect_ratios":[…], "tags":[…], "supports_unlim":false, "unlim":{"available":false,"remaining":null,"expires_at":null}}
```

**`generate_video`** / **`generate_image`** / **`generate_audio`** (each [O], `idempotentHint: false`):
- `params.model` (required); `prompt`; `medias: [{role, value}]`.
  - `value` must be a **confirmed `media_id` or a prior `job_id`**, **never an https URL**.
  - The role comes from the model's `medias[].roles`.
- `duration` (integer; unsupported values are clamped to the nearest allowed); `aspect_ratio`.
- `count` 1–4: variants of the same request, **each billed and returned as its own job**.
- `folder_id`, `use_unlim` (**send `false`**: if omitted, the server may answer `unlim_choice` and submit nothing),
  `use_free_gens`, `preset_id`, `preset_session_id`, `drama_ads_id`.
- **`additionalProperties` is allowed**, so model parameters from `models_explore get` (for example `mode`,
  `resolution`, `generate_audio`, `extension_mode`, `sound`, `quality`, `variant`) go flat inside `params`.
- Output: `results[]` (`{id, type, status, model}`; `id` is the job ID to poll), `request_id`, `error`, `adjustments`
  (server clamping notes), `recovery_tool`, `recovery_tool_args`, `input_check`, `cost`, `warning`, `next_step`, plus
  billing and upsell fields.
- Live example (2026-10-15): `{"params":{"model":"seedance_2_5","mode":"t2v","prompt":"…","duration":4,"resolution":"480p","aspect_ratio":"9:16","count":2,"use_unlim":false}}`
  returned `{"results":[{"id":"e621…","type":"video","status":"pending","model":"seedance_2_5"},{…}]}`. It was charged
  12 credits per variant.
- Its description says: **"On a transport timeout the submission outcome may be unknown: do not automatically resubmit."**

**`generate_video_batch`**: `{"requests":[{"index":0,"params":{…,"count":1}}]}`, 1–12 items. It returns
`{jobs:[{index, job_id, status, error}], submitted_count, failed_count}`. Not idempotent; there is no cost preflight
inside a batch.

**`estimate_video_cost`** [RIO]: `{"params": <same as generate_video>}` returns
`{cost:{credits, credits_exact}, adjustments, input_check, prepared_params, error}`. Use `prepared_params` to see the
server's clamping. There is no submit. Presets can't be quoted. [verified: snapshot outputSchema]

**`job_status`** [RIO]:
- Arguments: `{"jobId":"<uuid>","sync":false,"raw_data":false}`.
- Returns `generation` (`{id, status, results.rawUrl, model, params, type, batch_id, createdAt, folder_id}`), plus
  `poll_after_seconds` while the job is non-terminal. Error cases carry `error`, `errorCode` and `retryable`. Outputs
  also include upsell fields; ignore them. [verified: snapshot outputSchema]
- Statuses: `queued|pending`, `in_progress|processing`, `completed`, `failed`, `nsfw`, **`ip_detected`**, `canceled`.
- [verified: jutsu §4.4]

**`jobs_wait`** [RI]: `{"jobs":[{"job_id":"<uuid>","index":0}],"timeout_seconds":15}`, with 1–12 jobs; both keys are
required. It returns:

```json
{"jobs":[{"index":0,"job_id":"…","status":"in_progress","type":"image","model":"seedance_2_5"},
         {"index":1,"job_id":"…","status":"completed","type":"video","model":"…","result_url":"https://…/hf_….mp4"}],
 "summary":{"total":2,"completed":1,"failed":0,"active":1,"errors":0},
 "all_terminal":false,"timed_out":true,"poll_after_seconds":10}
```

`type` is unreliable until the job ends; ignore it. [verified: live answer in snapshot dir]

**`media_upload`**: `{"filename":"shot.mp4","content_type":"video/mp4"}` or `{"files":[…]}` (1–20). It returns
`uploads[].media_id`, `.upload_url` and `.url`. Then `PUT` the bytes, then **`media_confirm`**
`{"media_id"|"media_ids":[…],"type":"image|video|audio"}`.

**`media_import_url`**: `{"url":"https://…","type":"auto|image|video|audio"}` returns a confirmed `media_id`
(≤50 MB). This is the simplest way to hand our R2/S3 presigned URLs to MCP models.

**`balance`**: `{}` returns `{credits, subscription_plan_type, free_trial}`.
**`transactions`**: `{size≤100, cursor}` returns `items[]` (`created_at`, `credits` (negative for spend),
`action`, `display_name`) and `next_cursor`.

**Edit tools** (each `{"params": {…}}`; jutsu-verified arguments):
- `reframe {medias:[{role:"video",value}], aspect_ratio, duration_seconds?, resolution?}` (≤60 s source);
- `upscale_video {video_id, provider:"bytedance", resolution:"1080p|2k|4k", width, height, fps}` or
  `{video_id, provider:"topaz", resolution:"1080p|2160p"}`;
- `remove_background {media_id, media_type}` (the output MP4 has no alpha, on black);
- `dubbing {video_id, target_language}` (18 ISO-639-3 codes);
- `voice_change {video_id, voice_id, voice_type: preset|element}`.

Observed credit prices (2026-10-15): dubbing 3 credits/s, voice change about 0.1 credits/s,
`video_background_remover` 1 credit, `soul_2` 0.12 credits/image. [docs-summary, live: jutsu]

**There is no cancel tool.** Once submitted, MCP jobs run to completion.

### 6.5 MCP model catalog (`models_explore get`, 2026-11-20 export; 114 models)

Video models (ID — duration / resolution or mode / media roles) [verified: snapshot]:

| Model ID | Duration | Res / mode | Media roles | Notable params |
|---|---|---|---|---|
| `seedance_2_5` | 4–30 | 480p–4k | start_image, end_image, image_references, video_references, audio_references | `mode` t2v\|omni_reference\|video_edit\|video_extension; `extension_mode` backward\|forward; `draft` (480p) plus `draft_job_id` finalize; `generate_audio`; `bitrate_mode` |
| `seedance_2_5_flash` | 4–30 | 480p\|720p | same | `extension_mode` |
| `seedance_2_0`, `seedance_2_0_mini` | 4–15 | ≤4k / ≤720p | same | `genre` |
| `kling4_0` / `kling_4_0_flash` | 3–30 / 3–20 | 720p\|1080p / 720p | start_image, end_image (4.0), image_references, video_references | `kling_element_ids` |
| `kling3_0` | 3–15 | `mode` std\|pro\|4k | start_image, end_image | `sound` on\|off |
| `kling_o3_flf`, `kling_o3_image_reference`, `kling_video_edit`, `kling3_0_motion_control`, `kling3_0_turbo`, `kling2_6` | | | | `multi_shots`, `multi_prompt`, `background_source` |
| `veo3_1` | 4\|6\|8 | `quality` basic\|high\|ultra | start_image | `variant` veo-3-1-preview\|veo-3-1-fast |
| `veo3_1_lite` | 4\|6\|8 | — | start_image, end_image | `generate_audio` |
| `gemini_omni_flash_1_1` / `_1_2` | 3–10 / 3–15 | 360p–4k | start_image, end_image, image_references, video_references | |
| `minimax_h3` / `minimax_h3_max` / `minimax_hailuo` | 4–15 / 5–15 / 6\|10 | 2K / 480p\|768p / 512–1080 | keyframes and references | `batch_size` |
| `wan3_0`, `wan3_0_prime`, `wan2_7`, `wan2_6` | up to 30 | ≤1080p | start/end/refs/audio | `enable_thinking` |
| `cinematic_studio_video_4_0` (also 3.0, 3.5, v2) | 4–30 | ≤1080p | start/end/refs | `era_id`, `camera_model_id`, `camera_lens_id`, `camera_aperture_id`, … (camera controls by ID) |
| `flux_3_video`, `flux_3_video_edit`, `grok_video_v15(_lite)`, `happy_horse_video`, `intone`, `draw_to_video` | | | | |
| Utilities: `sync_so` (lipsync, `segments`), `topaz_video`, `topaz_hyperion_2_5`, `bytedance_video_upscale`, `fps_boost`, `video_deflicker`, `video_upscale`, `depth_anything_video`, `sam_3_video`, `video_background_remover`, `reframe`, `dubbing`, `voice_change`, `hf_mult_motion_control(_flash)` (Genjutsu), `hf_mult_replace_object(_flash)` | | | | |

Image model IDs:
- Soul: `soul_2`, `soul_v2`, `soul_cinematic`, `soul_cinema_studio`, `soul_location`, `soul_cast`;
- Nano Banana: `nano_banana`, `nano_banana_2`, `nano_banana_2_1` (with `thinking_level`, `enable_web_search`,
  `seed`), `nano_banana_2_lite`, `nano_banana_pro`, `nano_banana_2_shots`;
- GPT Image: `gpt_image_2`, `gpt_image_2_5`, `gpt_image_2_6`, `gpt_image_2_6_flare`; plus `openai_hazel`;
- Seedream: `seedream_v4_5`, `seedream_v5_lite`, `seedream_v5_pro`, `seedream_5_0_flash`, `seedream_5_5`;
- FLUX: `flux_2`, `flux_2_pro_outpaint`, `flux_3_image`, `flux_kontext`;
- Grok: `grok_image`, `grok_image_2_0`;
- Kling: `kling_image_4_0`, `kling_omni_image`;
- Ideogram and Recraft: `ideogram_4_5`, `ideogram_4_6`, `ideogram_4_6_precise_edit`, `ideogram_vector`,
  `recraft_v4_1`, `recraft_v4_styles`;
- Others: `minimax_h3_image`, `z_image`;
- Studios and utilities: `cinematic_studio_2_5`, `cinematic_studio_image`, `marketing_studio_image`,
  `marketing_studio_2_image`, `ms_image`, `image_auto`, `image_command`, `image_decompose`, `outpaint`,
  `image_background_remover`, `bytedance_image_upscale`, `topaz_image`, `topaz_image_generative`, `3d_jutsu_angles`.

Audio and 3D models are discoverable with `type: audio|3d`. The CLI lists `seed_audio`, `sonilo_music`,
`mirelo_text_to_audio`, `text2speech_v2` and `inworld_text_to_speech`, plus 3D `image_to_3d` and
`multi_image_to_3d`. [verified: CLI `MODELS.md`]

The image list in the export is the first page only (`has_more: true`). Always paginate.

REST and MCP name mapping, for routing the same intent to either provider [inferred from names and schemas]:

| MCP `model` | REST path |
|---|---|
| `seedance_2_5` | `bytedance/seedance-2.5/*` |
| `kling3_0` | `kling-video/v3.0/{std\|pro\|4k}/*` |
| `kling4_0` / `kling_4_0_flash` | `kling-video/v4.0[-flash]/*` |
| `kling_o3_flf` | `kling-video/o3/first-last-frame` |
| `wan3_0[_prime]` | `alibaba/wan-3.0[-prime]/*` |
| `wan2_7` | `wan/v2.7/*` |
| `minimax_h3` | `minimax/h3/*` |
| `minimax_hailuo` | `minimax/hailuo-2.3/standard/*` |
| `cinematic_studio_video_4_0` | `higgsfield/cinema-studio/4.0` |
| `hf_mult_motion_control` | `higgsfield/genjutsu/motion-transfer/v1.0` |
| `hf_mult_replace_object` | `higgsfield/genjutsu/object-swap/v1.0` |
| `soul_2` | `higgsfield-ai/soul/v2/standard` |
| `grok_image_2_0` | `xai/grok-imagine-image-2.0` |

REST and MCP differ in several ways [verified: jutsu §5]:
- Media: URLs in named fields (REST) vs `medias[{role, value: media_id}]` (MCP).
- Mode: endpoint suffix (REST) vs a `mode` param (MCP).
- Seedance `bitrate_mode` default: `high` (REST) vs `standard` (MCP).
- Frames: Seedance frames on REST use the `image-to-video` endpoint; on MCP, `mode: omni_reference` with
  `start_image`/`end_image`.
- Moderation: MCP adds `ip_detected`.

---

## 7. Integration recommendations for our TypeScript backend

### 7.1 Architecture

```
Director (Claude) ── our tools ──► Job queue (Postgres) ──► worker ─┬─► HiggsfieldRestProvider   (api.higgsfield.ai, Key)
                                                                     └─► HiggsfieldMcpProvider    (mcp.higgsfield.ai, OAuth per user)
webhook route ◄── Higgsfield (REST only) ── marks jobs; sweeper polls the rest
```

- `provider_credentials` table:
  `(user_id, provider, kind: "api_key"|"oauth", ciphertext, client_info_json, tokens_json, expires_at, issuer, scopes)`.
  Encrypt with AES-GCM using a KMS or env master key.
- The provider is chosen per shot by `model` availability: REST-only, MCP-only, or both. Prefer REST when both are
  available, because it is idempotent, has webhooks and can cancel.
- Also consider whose money pays: the user's own API key, our platform key (allowed when our app adds value, per
  ToS §11.5), or the user's Higgsfield plan through MCP.

### 7.2 REST provider adapter (sketch)

```ts
// lib/providers/higgsfield/rest.ts
const HF = "https://api.higgsfield.ai";
export type HfStatus = "queued" | "in_progress" | "completed" | "failed" | "nsfw" | "canceled";
export class HfError extends Error {
  constructor(public kind: "busy"|"unavailable"|"server"|"unauthorized"|"insufficient_funds"|"not_found"|"idempotency_mismatch"|"invalid",
              public status: number, public detail: string, public code?: string, public retryAfterMs?: number, public correlationId?: string) {
    super(`Higgsfield ${status} ${kind}: ${detail}`);
  }
  get retryable() { return ["busy", "unavailable", "server"].includes(this.kind); }
}
// The API rejects null. Seedance schemas reject "" and [] (minLength/minItems 1) and unknown keys.
// Genjutsu accepts prompt: "", so pass keep: ["prompt"] for those models (driven by the ModelSpec registry).
const dropEmpty = (o: Record<string, unknown>, keep: string[] = []) =>
  Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== null && v !== undefined &&
    (keep.includes(k) || (v !== "" && !(Array.isArray(v) && v.length === 0)))));

export class HiggsfieldRest {
  constructor(private credential: string /* "KEY_ID:KEY_SECRET" */) {
    if (!/^[^:\s]+:[^:\s]+$/.test(credential)) throw new Error("Higgsfield key must be KEY_ID:KEY_SECRET");
  }
  private async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(HF + path, {
      method, redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { Authorization: `Key ${this.credential}`, Accept: "application/json",
                 ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw await toHfError(res);
    return res;
  }
  async submit(modelPath: string, input: Record<string, unknown>, o: { idempotencyKey: string; webhookUrl?: string; expiresAfterSec?: number; keepEmpty?: string[] }) {
    const q = o.webhookUrl ? `?hf_webhook=${encodeURIComponent(o.webhookUrl)}` : "";
    const res = await this.send("POST", `/${modelPath}${q}`, dropEmpty(input, o.keepEmpty), {
      "Idempotency-Key": o.idempotencyKey,
      ...(o.expiresAfterSec ? { "Hf-Expires-After": String(o.expiresAfterSec) } : {}),
    });
    const j = await res.json() as { request_id: string; status: string; expires_after?: number };
    return { externalId: j.request_id, correlationId: res.headers.get("x-correlation-id") ?? undefined, expiresAfter: j.expires_after };
  }
  async poll(requestId: string) {
    const j = await (await this.send("GET", `/requests/${encodeURIComponent(requestId)}/status`)).json() as any;
    const s = j.status === "cancelled" ? "canceled" : j.status;
    const status: HfStatus = ["queued","completed","failed","nsfw","canceled"].includes(s) ? s : "in_progress";
    const urls = [j.video?.url, ...(j.images ?? []).map((i: any) => i.url), j.audio?.url, ...(j.audios ?? []).map((a: any) => a.url)].filter(Boolean);
    return { status, outputs: urls as string[], error: j.error ?? undefined, expiresAt: j.expires_at ?? undefined, raw: j };
  }
  async cancel(requestId: string): Promise<"canceled" | "already_started"> {
    try { await this.send("POST", `/requests/${encodeURIComponent(requestId)}/cancel`); return "canceled"; }
    catch (e) { if (e instanceof HfError && e.status === 400) return "already_started"; throw e; }
  }
  async deleteData(requestId: string) { try { await this.send("DELETE", `/requests/${encodeURIComponent(requestId)}`); } catch (e) { if (!(e instanceof HfError && e.kind === "not_found")) throw e; } }
  async estimate(modelPath: string, input: Record<string, unknown>) {
    return (await (await this.send("POST", `/estimate/${modelPath}`, dropEmpty(input))).json()) as { usd: string; credits?: string };
  }
  async upload(bytes: Uint8Array, contentType: string): Promise<string> {
    const slot = await (await this.send("POST", "/files/generate-upload-url", { content_type: contentType })).json() as
      { public_url: string; upload_url: string; upload_headers?: Record<string, string> };
    if (!slot.upload_url.startsWith("https://")) throw new Error("non-https upload_url");
    const put = await fetch(slot.upload_url, { method: "PUT", body: bytes, redirect: "error",
      headers: slot.upload_headers ?? { "Content-Type": contentType } });   // NO Authorization header
    if (!put.ok) throw new Error(`upload PUT ${put.status}`);
    return slot.public_url;
  }
  async listModels(p: { search?: string; output_type?: string; operation_type?: string; include_schema?: boolean } = {}) {
    const q = new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    return (await this.send("GET", `/models?${q}`)).json();  // undocumented route: tolerate 404/405/410
  }
}

async function toHfError(res: Response): Promise<HfError> {
  const text = await res.text(); let detail = text.slice(0, 500), code: string | undefined, retryAfterBody: number | undefined;
  try {
    const b = JSON.parse(text); const d = b.detail; code = b.code;
    if (typeof d === "string") detail = d;
    else if (Array.isArray(d)) detail = d.map((x: any) => `${(x.loc ?? []).join(".")}: ${x.msg}`).join("; ");
    else if (d && typeof d === "object") { code = d.code ?? code; detail = d.message ?? JSON.stringify(d); retryAfterBody = d.retry_after_seconds; }
  } catch {}
  const ra = Number(res.headers.get("retry-after")); const retryAfterMs = Number.isFinite(ra) && ra > 0 ? ra * 1000 : retryAfterBody ? retryAfterBody * 1000 : undefined;
  const cid = res.headers.get("x-correlation-id") ?? undefined; const s = res.status;
  if (s === 429 || (s === 400 && /Maximum number of concurrent requests/i.test(detail))) return new HfError("busy", s, detail, code, retryAfterMs, cid);
  if (s === 401 || (s === 403 && /api_key_(expired|disabled)/.test(code ?? ""))) return new HfError("unauthorized", s, detail, code, undefined, cid);
  if (s === 403) return new HfError("insufficient_funds", s, detail, code, undefined, cid);
  if (s === 404) return new HfError("not_found", s, detail, code, undefined, cid);
  if (s === 422 && /Idempotency-Key/i.test(detail)) return new HfError("idempotency_mismatch", s, detail, code, undefined, cid);
  if (s === 423 || s === 503) return new HfError("unavailable", s, detail, code, retryAfterMs, cid);
  if (s >= 500) return new HfError("server", s, detail, code, retryAfterMs, cid);
  return new HfError("invalid", s, detail, code, undefined, cid);
}
```

**Generic task → REST input mapping** (worker-side). A `ModelSpec` registry is generated from `/models?include_schema=true`, with a checked-in fallback built from §2.12.

| Generic field | Seedance 2.5 | Kling 3.0 / 4.0 | Wan 3.0 / 2.7 | LTX-2.5 | Cinema Studio 4.0 |
|---|---|---|---|---|---|
| prompt | `prompt` (≥1 char) | `prompt` | `prompt` | `prompt` | `prompt` |
| negative prompt | none: append "Avoid: …" to the prompt | none (2.5-turbo has `negative_prompt`) | 2.7: `negative_prompt`; 3.0: none | none | none |
| start frame | endpoint `image-to-video`, `image_url` | i2v `image_url` (4.0: + `end_image_url`); 3.0 end frame via `o3/first-last-frame` | `image_url` | `image_url` | `image_urls[0]` (no explicit role; tag in prompt) |
| end frame | `end_image_url` | 4.0 `end_image_url`; O3 `last_frame_url` | `end_image_url` | `end_image_url` | — |
| image refs | `reference-to-video` `image_urls` ≤30 | 4.0 ref `image_urls` ≤10 (`@image_1` tokens) | ref `image_urls` ≤10 | — | `image_urls` ≤30 |
| continue a clip | `video-extend` `video_url` + `duration` | 4.0 `reference-to-video`/`video-edit` | ref `video_urls` | — | `video_urls` |
| duration | 4–30 (int) | 3–15 (3.0), 3–30 (4.0) | 2–30 / 2–15 | `duration*` 6\|8\|10 | 4–30 |
| aspect | `aspect_ratio` (no auto; i2v: none) | t2v `aspect_ratio` | incl. `adaptive` | 16:9\|9:16 | fixed list (no auto) |
| resolution | `resolution` | endpoint `std`/`pro`/`4k` (3.0); `resolution` (4.0) | `resolution` | `resolution` | 480p\|720p |
| audio on/off | `generate_audio` | 3.0 `sound` on\|off | `generate_audio` (3.0) | `generate_audio` | `generate_audio` |
| seed | — | — | `seed` | — | — |
| camera motion | in the prompt | in the prompt | in the prompt | **`camera_movement`** enum | **`camera_movement`** (33) + lens/aperture/etc. |

### 7.3 MCP client provider with `@modelcontextprotocol/sdk` (v1.32.2)

[verified: `dist/esm/client/auth.d.ts`, `streamableHttp.d.ts`, `index.d.ts` from the npm tarball]

- `OAuthClientProvider` members:
  - `get redirectUrl()`, `get clientMetadata()`, `clientMetadataUrl?` (CIMD), `state?()`;
  - `clientInformation()` / `saveClientInformation?()`, `tokens()` / `saveTokens()`;
  - `redirectToAuthorization(url)`, `saveCodeVerifier()` / `codeVerifier()`;
  - `invalidateCredentials?(scope)`, `saveDiscoveryState?()` / `discoveryState?()`, `validateResourceURL?()`.
- `auth(provider, { serverUrl, authorizationCode?, scope?, resourceMetadataUrl?, fetchFn? })` returns
  `'AUTHORIZED' | 'REDIRECT'`.
- `StreamableHTTPClientTransport(url, { authProvider, requestInit, fetch, redirectPolicy, reconnectionOptions, sessionId })`
  has `finishAuth(code)` and `terminateSession()`.
- The SDK picks **`authorization_servers[0]`** from the PRM, which is Clerk. That sidesteps Higgsfield's
  `mcp.higgsfield.ai` AS-metadata issuer mismatch.
- It binds stored client info and tokens to that AS URL. It does **not** validate a callback `iss` itself.
  [verified: `auth.js` `discoverOAuthServerInfo`, `discardIfIssuerMismatch`]

```ts
// lib/providers/higgsfield/mcpAuth.ts — server-side, one provider instance per (userId) request
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";

export const HF_MCP_URL = "https://mcp.higgsfield.ai/mcp";
export class DbOAuthProvider implements OAuthClientProvider {
  pendingAuthUrl?: URL;                                   // captured instead of redirecting (we're on the server)
  constructor(private userId: string, private store: CredentialStore, private appOrigin: string) {}
  get redirectUrl() { return `${this.appOrigin}/api/integrations/higgsfield/callback`; }
  // CIMD: host this JSON at the URL (client_id === URL). Clerk advertises client_id_metadata_document_supported: true.
  clientMetadataUrl = `${process.env.APP_ORIGIN}/.well-known/higgsfield-oauth-client.json`;
  get clientMetadata(): OAuthClientMetadata {
    return { client_name: "Our Studio", redirect_uris: [this.redirectUrl], grant_types: ["authorization_code", "refresh_token"],
             response_types: ["code"], token_endpoint_auth_method: "none", scope: "openid email offline_access" };
  }
  async state() { return this.store.newOAuthState(this.userId); }             // verify on callback
  async clientInformation() { return this.store.get(this.userId, "client_info") as Promise<OAuthClientInformationMixed | undefined>; }
  async saveClientInformation(ci: OAuthClientInformationMixed) { await this.store.put(this.userId, "client_info", ci); }
  async tokens() { return this.store.get(this.userId, "tokens") as Promise<OAuthTokens | undefined>; }
  async saveTokens(t: OAuthTokens) { await this.store.put(this.userId, "tokens", { ...t, obtained_at: Date.now() }); }
  redirectToAuthorization(url: URL) { this.pendingAuthUrl = url; }
  async saveCodeVerifier(v: string) { await this.store.put(this.userId, "pkce_verifier", v); }
  async codeVerifier() { return (await this.store.get(this.userId, "pkce_verifier")) as string; }
  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") { await this.store.invalidate(this.userId, scope); }
}

// app/api/integrations/higgsfield/connect/route.ts
//   const p = new DbOAuthProvider(userId, store, origin);
//   if ((await auth(p, { serverUrl: HF_MCP_URL, scope: "openid email offline_access" })) === "REDIRECT") return Response.redirect(p.pendingAuthUrl!, 302);
// app/api/integrations/higgsfield/callback/route.ts
//   verify `state`; do NOT strictly enforce `iss` (Clerk may send https://clerk.higgsfield.ai or https://higgsfield.ai/_clerk)
//   await auth(p, { serverUrl: HF_MCP_URL, authorizationCode: code })  // -> "AUTHORIZED", tokens saved
```

Worker usage:

```ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

async function withHiggsfield<T>(userId: string, fn: (c: Client) => Promise<T>) {
  const provider = new DbOAuthProvider(userId, store, process.env.APP_ORIGIN!);
  const client = new Client({ name: "our-studio-worker", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(HF_MCP_URL), { authProvider: provider })); // refreshes on 401
  try { return await fn(client); } finally { await client.close(); }
}

// Submit one shot (NOT idempotent: write our job row as "submitting" first; never auto-resubmit on timeout)
const res = await withHiggsfield(userId, (c) => c.callTool({ name: "generate_video", arguments: {
  context: "Generate scene 3 of an auto-directed short film",
  params: { model: "seedance_2_5", mode: "omni_reference", prompt, duration: 8, resolution: "720p", aspect_ratio: "16:9",
            generate_audio: true, use_unlim: false, medias: [{ role: "start_image", value: startFrameMediaId }] } } }));
// parse: res.structuredContent?.results?.[0]?.id (fallback: JSON.parse(res.content[0].text)); res.isError => see §7.6 rule 2
// Poll: callTool("jobs_wait", { jobs: [{ job_id, index: 0 }], timeout_seconds: 15 }) until status is terminal → download result_url
```

### 7.4 Claude Director and Higgsfield MCP

**Option A (recommended for autonomy): our own tools.** Give the Director a small toolset of our own:
`plan_scene`, `generate_shot`, `extend_shot`, `generate_keyframe`, `quote`, `check_job`, `assemble_timeline`.
The worker routes them to REST or MCP. This keeps:
- budgets and spend caps;
- idempotency, which is critical because MCP `generate_*` is not idempotent;
- retries, webhooks and storage in our code.

Claude never sees Higgsfield upsell outputs.

**Option B: Claude API MCP connector, for discovery or interactive chat.** [verified: claude-api skill `shared/tool-use-concepts.md` §MCP Connector]
- Beta `mcp-client-2025-11-20` on `client.beta.messages.create(...)`.
- **Both halves are required.** Every server in `mcp_servers` must be referenced by exactly one `mcp_toolset`.
- Anthropic does **no OAuth** here. We pass a fresh access token as `authorization_token`. Refresh it with the SDK's
  `auth()` or the token endpoint before every request. Tokens are short-lived, and their lifetime is unknown.
- **Always use allowlist mode.** The full Higgsfield tool list is over 1.25M characters.

```ts
const msg = await anthropic.beta.messages.create({
  model: "claude-opus-5-5", max_tokens: 16000, betas: ["mcp-client-2025-11-20"],
  mcp_servers: [{ type: "url", url: "https://mcp.higgsfield.ai/mcp", name: "higgsfield", authorization_token: accessToken }],
  tools: [{ type: "mcp_toolset", mcp_server_name: "higgsfield",
            default_config: { enabled: false },
            configs: { models_explore: { enabled: true }, estimate_video_cost: { enabled: true }, estimate_image_cost: { enabled: true },
                       list_voices: { enabled: true }, job_status: { enabled: true }, jobs_wait: { enabled: true }, balance: { enabled: true } } }],
  messages,
});
// Response content includes mcp_tool_use / mcp_tool_result blocks. Keep paid generate_* OFF here (no idempotency/cancel);
// if enabled for interactive use, require human confirmation in our UI.
```

**Option C: Managed Agents** (if the Director runs there). The agent declares
`mcp_servers: [{type:"url", name:"higgsfield", url:"https://mcp.higgsfield.ai/mcp"}]`, which has no auth field, plus
`mcp_toolset` with `default_config: {enabled:false}`. In Managed Agents, `configs` is an array of `{name, enabled,
permission_policy}`.

Store the user's token in a **vault** credential [verified: claude-api skill `shared/managed-agents-tools.md` §Vaults]:

```json
{"display_name":"Higgsfield (user 123)","auth":{"type":"mcp_oauth","mcp_server_url":"https://mcp.higgsfield.ai/mcp",
 "access_token":"…","expires_at":"…","refresh":{"refresh_token":"…","client_id":"<our CIMD URL or DCR client_id>",
 "token_endpoint":"https://clerk.higgsfield.ai/oauth/token","token_endpoint_auth":{"type":"none"}}}}
```

Anthropic auto-refreshes this credential.
- **Unverified:** whether Clerk's refresh requires the RFC 8707 `resource` parameter. If refresh fails, keep the refresh
  on our side instead.
- `mcp_toolset` defaults to `always_ask`. Keep it that way for any paid tool.

### 7.5 Continuous-movie building blocks (what Higgsfield gives us)

| Need | REST | MCP |
|---|---|---|
| Extend the last shot | `bytedance/seedance-2.5/video-extend` (`video_url`, `duration` = new seconds) | `seedance_2_5` `mode:"video_extension"`, `extension_mode:"forward"\|"backward"`, `medias:[{role:"video_references",value}]`. Returns the new part only |
| Frame-chained cuts (last frame → next start) | Extract the last frame with FFmpeg, upload it, then i2v `image_url` (+ `end_image_url`) on Seedance 2.5, Wan 3.0, Kling 4.0, LTX, PixVerse, MiniMax H3 | `start_image` / `end_image` roles |
| Character consistency | Soul ID (`/v1/custom-references` → `custom_reference_id` on Soul v2 i2i); reference images (`image_urls`) on Seedance, Kling 4.0, Wan, Cinema Studio | `show_characters` (Soul), `show_reference_elements` / `manage_reference_elements` (character, environment, prop), `kling_element_ids` |
| Multi-shot in one call | Kling `multi_shots`; Cinema Studio | Kling `multi_shots` + `multi_prompt`; `cinematic_studio_video_3_5` multi-shot |
| Cheap previews | Lower resolution (480p) | `seedance_2_5` `draft:true` (480p) → finalize with `draft_job_id` within 7 days |
| Edit itself | `seedance-2.5/video-edit`, `kling-video/{o3,v4.0}/video-edit`, Genjutsu object swap / restyle | `kling_video_edit`, `flux_3_video_edit`, `reframe`, `remove_background`, `upscale_video`, `voice_change`, `dubbing`, `sync_so` lipsync, `video_analysis_*` (scene breakdown for self-critique), `virality_predictor` |
| Camera motion | LTX `camera_movement`; Cinema Studio `camera_movement`/lens/aperture; legacy DoP motions (v1) | Cinema Studio `camera_*_id`; prompt |
| Audio | `generate_audio` / `sound`; reference audio | `generate_audio`, plus `seed_audio`, `sonilo_music`, `text2speech_v2` via `generate_audio` |

### 7.6 Operational rules for the worker

1. REST submit: `Idempotency-Key = job.id`. Retry 5xx, network errors and 429 (after `Retry-After`) with the
   **same** key. Never regenerate the key after a 422 mismatch.
2. MCP submit:
   - Persist "submitting" before the call.
   - On a timeout or an ambiguous error, mark `outcome_unknown` and reconcile by listing recent generations
     (`show_generations` with `only_completed:false`, matching prompt and model and time) **before** any resubmit.
   - An `isError` text starting with `Invalid request:` or `Error starting generation:` is a clean refusal: nothing
     was charged. JSON-RPC errors `-32600`, `-32601` and `-32602` are refusals; others are ambiguous.
   - [docs-summary, live: jutsu §4.3]
3. Poll REST every 2 s → ×1.5 → 10 s, or wait for the webhook. Poll MCP with `jobs_wait` in groups of ≤12,
   sleeping `poll_after_seconds` (clamped to 1–30 s).
4. On `completed`, download every URL to our storage immediately. Then optionally `DELETE /requests/{id}` (REST).
5. Pre-flight cost with `POST /estimate` (REST) or `estimate_video_cost` (MCP). Enforce per-run budgets in our DB.
6. Run a per-credential concurrency semaphore. The REST default is 2; raise it from account settings.
7. Schema drift: every night, re-pull `GET /models?include_schema=true` (REST) and `tools/list` plus
   `models_explore list/get` (MCP). Diff them into our `model_specs` table and alert on removed or changed models.

### 7.7 Unknowns to resolve by runtime discovery or a first live run

- **MCP `tools/list` contents and schemas.** They change weekly (47 → 218 tools in five months). Never hard-code
  beyond the core contracts in §6.4. Find tools by name and hide features whose tool is missing.
- **MCP model IDs, params, media roles, aspect ratios and durations.** Use `models_explore list|get` and paginate.
  Older versions appear first within a family.
- REST `/models` is an undocumented route and may disappear. Fall back to the checked-in registry and
  `/estimate` probes.
- Whether REST Seedance 2.5 accepts `1080p`/`4k`. The nodetool schema shows 480p|720p, while the pricing pages and
  MCP list 1080p/4k.
- REST `video-extend`: does it return only the new part or the whole clip? MCP returns the new part only.
- REST availability of `bytedance/seedream/v4/text-to-image`, `flux-pro/kontext/max/text-to-image`, DoP and Speak.
- Clerk OAuth access and refresh token lifetimes. Whether refresh needs `resource`. Whether the CIMD `client_id`
  host must be allowlisted by Higgsfield. (jutsu's GitHub Pages URL worked on 2026-10-16.)
- RFC 9207 `iss` value on the callback (`https://clerk.higgsfield.ai` vs `https://higgsfield.ai/_clerk`).
- MCP rate and concurrency limits per plan. MCP credit-to-USD rate per plan.
- MCP charging for partially failed `generate_video_batch` calls and for lost-answer resubmits.
- Webhook signature and retry behavior: documented, but "not checked live" by the gateway author.
- Max upload sizes per model on REST. MCP `media_import_url` is ≤50 MB.
- Whether Higgsfield's ToS allows automated multi-hour MCP usage on end-user plans at volume. Respect any per-user
  consent and review before launch.

---

## 8. Quick reference card

```
REST   base https://api.higgsfield.ai        auth  Authorization: Key ID:SECRET
       POST /{model_path}[?hf_webhook=URL]   hdrs  Idempotency-Key, Hf-Expires-After(3600..604800)
       GET  /requests/{id}/status            POST /requests/{id}/cancel (202|400)   DELETE /requests/{id}
       POST /estimate/{model_path}           POST /files/generate-upload-url → PUT presigned (no auth)
       GET  /models?include_schema=true      GET /models/usage                      v1: /v1/custom-references
       statuses queued|in_progress|completed|failed|nsfw|canceled ; outputs video.url | images[].url | audio(s)
       webhook: Standard Webhooks (webhook-id/-timestamp/-signature, HMAC-SHA256 "id.ts.body", whsec_ base64 key)
MCP    https://mcp.higgsfield.ai/mcp  (Streamable HTTP, protocol 2025-06-18)
       PRM  /.well-known/oauth-protected-resource/mcp → AS https://clerk.higgsfield.ai
       AS   /oauth/authorize /oauth/token /oauth/register /oauth/token/revoke ; PKCE S256 ; CIMD supported
       scope "openid email offline_access" ; resource=https://mcp.higgsfield.ai/mcp
       core: models_explore, generate_{image,video,audio}[_batch], estimate_*_cost, job_status, jobs_wait,
             media_upload/media_confirm/media_import_url, balance, transactions, list_voices,
             show_characters, show_reference_elements, reframe, upscale_video, remove_background, voice_change, dubbing
       args: {"params":{"model":…, "prompt":…, "medias":[{"role":…,"value":media_id|job_id}], …model params…, "use_unlim":false}}
```

---

## 9. Blocked or unverified sources

- `docs.higgsfield.ai` (incl. `llms-full.txt`, `openapi.json`) and `mcp.higgsfield.ai/.well-known/*` were blocked
  (`ENOTFOUND`, two attempts each). Their facts here come via jutsu, the gateway, Corsair or search summaries.
  Allow these hosts in the network settings to re-verify.
- GitHub issue threads (higgsfield-ai/cli #68, #75, #77, #81, #121; hermes-agent #112060) were read only through
  search summaries. GitHub API access to that repo is not enabled in this session.
- `open.higgsfield.ai`, `console.higgsfield.ai`, `dash.higgsfield.ai` (pricing JSON) and the Higgsfield help center
  were not fetched directly.

## 10. Source index

| Tag in text | Source | Date |
|---|---|---|
| PyPI SDK | `higgsfield-client` 0.2.0 wheel: `higgsfield_client/http/client.py`, `auth.py`, `utils.py`, `types_.py`, `http/retry.py`, `agents/{resources,types,errors}.py`, METADATA README. Repo https://github.com/higgsfield-ai/higgsfield-client | 2026-09-17 |
| npm SDK | `@higgsfield/client` 0.2.6: `dist/client.js`, `dist/v2/client.js`, `dist/v2/types.d.ts`, `dist/helpers.d.ts`, `dist/types.d.ts`, `dist/config.js`, `dist/agents/*`, README. Repo https://github.com/higgsfield-ai/higgsfield-js | 2026-10-06 / 2026-11-12 |
| CLI | https://github.com/higgsfield-ai/cli `README.md`, `MODELS.md` (commit fd21e7c); npm `@higgsfield/cli` 1.2.2 (`install.js`, `checksums.json`); static `strings` of the `hf_1.2.2_linux_amd64` binary; npm `@higgsfield/cloud-cli` 0.1.2 | 2026-10-16 |
| Skills | https://github.com/higgsfield-ai/skills (`INSTALL*.md`, `higgsfield-generate/references/model-catalog.md`, `higgsfield-websites/references/{auth,fnf-sdk}.md`) | 2026-11-05 |
| jutsu | https://github.com/jutsuhq/jutsu-studio `docs/higgsfield-api.md` (reviewed 2026-11-10), `docs/mcp-snapshots/2026-11-20.json` (218 tools, 114 model `get` answers), `docs/mcp-snapshots/live-2026-10-15/*.json`, `docs/oauth-client.json` | 2026-11-23 |
| gateway | https://github.com/jutsuhq/higgsfield-gateway `docs/higgsfield-api.md`, `docs/costs.md`, `src/higgsfield.ts`, `src/webhook.ts` | 2026-10-26 / 11-19 |
| Corsair | npm `@corsair-dev/higgsfield` 0.1.0 `dist/index.js`, `dist/client.d.ts`, `dist/endpoints/types.d.ts`, `dist/webhooks/types.d.ts`, README | 2026-11-09 |
| nodetool | npm `@nodetool-ai/higgsfield-nodes` 0.8.17 `dist/higgsfield-manifest.json` (80 models with fields), `dist/schema-fixtures/*` | 2026-11-26 |
| Hikhakk | https://github.com/Hikhakk/higgsfield-mcp-unified `src/higgsfield_mcp/{models.py,backends/official.py,errors.py}`, `docs/superpowers/specs/2026-06-21-higgsfield-mcp-elevation-design.md` | 2026-10-17 |
| zerodot, n8n | npm `@zerodot/higgsfield` 1.0.1, `n8n-nodes-higgsfield` 0.1.1 | 2026-10/11 |
| geopopos | https://github.com/geopopos/higgsfield_ai_mcp `src/higgsfield_mcp/client.py`, README | 2025-11-03 |
| MCP SDK | npm `@modelcontextprotocol/sdk` 1.32.2 `dist/esm/client/{auth,streamableHttp,index}.d.ts`, `auth.js` | 2026-10-23 |
| Claude API | bundled claude-api skill: `shared/tool-use-concepts.md` (MCP connector), `shared/managed-agents-tools.md` (MCP servers, vault `mcp_oauth`) | 2026-11 |
| Issues and help center (search summaries) | higgsfield-ai/cli issues #68, #75, #77, #81, #121; higgsfield-js #36; higgsfield-client #10; NousResearch/hermes-agent #112060, #82416, PR #112195; anthropics/claude-ai-mcp #321, #445, #1303; higgsfield.ai help center "How do I connect Higgsfield to Claude", "What is Higgsfield MCP"; Scalekit, Composio, MCPBundles listings | 2026 |
