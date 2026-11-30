# Architecture & build contract

An original AI film studio: every image / video / audio model behind one studio UI
(Higgsfield-class feature set) plus the **Director**: one prompt → a complete movie that
keeps going (series / infinite live channel), plans, shoots, QA-checks and **edits itself**
on a multi-track timeline the user can override.

Brand name comes from `src/lib/brand.ts` (`NEXT_PUBLIC_APP_NAME` overrides). Never use
another company's name, logo or trade dress in UI copy; vendor *model* names (Kling, Veo,
Seedance…) are fine in model pickers.

Research to build from (read the sections relevant to you, not everything):

| File | Use it for |
|---|---|
| `docs/research/01-higgsfield-teardown.md` | feature inventory, camera-motion / effects / apps catalogs (§4–§6), parity checklist §14, where we win §15, name map App. A |
| `docs/research/02-ui-generation-patterns.md` | shell, composer, model picker, takes/results, explore patterns (§4–§5) |
| `docs/research/04-higgsfield-api-mcp.md` | Higgsfield REST API + official MCP (OAuth via Clerk), TS adapter sketch §7 |
| `docs/research/05-fal-catalog.md` | fal queue API §2–§8, endpoint catalog §9–§17 with params (App. A), continuous-movie primitives §10 |
| `docs/research/07-oss-long-video-editing.md` | Director techniques §4–§7, FFmpeg editing recipes §8, HLS live channel §9, ComfyUI API §12 |
| `docs/design/DESIGN_SYSTEM.md` | the visual system (tokens, type, components, page specs) — UI work only |

## 1. Stack & conventions

- **Next.js 16.4 App Router**, React 19.3, TypeScript strict, Tailwind v4 (CSS-first, `src/app/globals.css`).
  Read `node_modules/next/dist/docs/` for anything you are unsure about. Notable: `params`,
  `searchParams`, `cookies()`, `headers()` are **async**; `middleware.ts` is now `proxy.ts`;
  `cacheComponents` is **off** (classic dynamic rendering); route handlers return `Response`.
  Use the global helper types `PageProps<'/app/x/[id]'>` / `LayoutProps<'/'>`.
- **zod 4.6** (`z.email()`, `z.record(key, value)` needs 2 args, `.default()` fills output type).
- **Drizzle 0.45** on Postgres (`DATABASE_URL`) or embedded **PGlite** (default, `DATA_DIR/pglite`).
  Import `db` from `@/server/db`, tables from `@/server/db/schema`. Use the query builder
  (works on both drivers); avoid raw `db.execute` shapes (`rows()` helper normalizes).
  Schema change → edit `schema.ts` → `pnpm db:generate` (creates `drizzle/NNNN_*.sql`).
- **Server-only code** lives in `src/server/**` and starts with `import "server-only"`.
  Isomorphic types/data live in `src/lib/**` (no server imports there).
- **IDs**: `newId("gen")` from `@/lib/ids` (prefixes in `ID_PREFIX`).
- **Env**: only via `env` from `@/server/env` (zod-validated; everything optional).
- **Auth**: Better Auth (`@/server/auth` → `getAuth()`, `authenticateRequest(req)`;
  `@/server/auth/session` → `getSessionUser()`, `requireUser()`, `requireAdmin()` for pages).
  API keys (`evr_…`, `@/server/apikeys`) authenticate `/api/v1/*` and the MCP server.
- **Route handlers**: always wrap with `route()` / `publicRoute()` from `@/server/http`
  (auth, `boot()`, error mapping: `HttpError`, `ZodError`→400, `InsufficientCreditsError`→402).
  Parse bodies with `parseBody(req, schema)`. Return DTOs from `src/lib/api/types.ts`.
- **Jobs**: Postgres queue (`@/server/jobs`). `defineJob({ type, handler })` in
  `src/server/jobs/handlers/<owner>.ts`. Handlers return `{status:"done"}`,
  `{status:"wait", delayMs, state}` (re-entrant: poll providers / wait for children without
  holding a worker slot) or `{status:"fail", error, retryable}`. Use `ctx.enqueueChild` to
  fan out; parents are woken automatically when a child finishes. `onFinalFailure` for
  refunds/cleanup. Heavy FFmpeg work: `heavy: true`.
- **Realtime**: `publish({type, userId, id, data})` from `@/server/events/bus` after every state
  change the UI shows. Browsers subscribe through `GET /api/events` (SSE).
- **Credits**: `debit` / `credit` / `refundRef` from `@/server/credits` (atomic, ledgered).
  1 credit ≈ $0.01 of provider cost × margin. BYOK and mock generations cost 0 credits.
- **Storage**: `storage()` + `keys` from `@/server/storage` (local FS or S3/R2/MinIO);
  browsers get signed URLs (`/api/files/<key>?exp&sig` locally, presigned on S3).
- **Boot**: `src/instrumentation.ts` → `boot()` (migrations, provider + job registration,
  embedded worker when `WORKER_MODE=embedded`). Scripts use `tsx --tsconfig tsconfig.scripts.json`
  (shims `server-only`). Tests: vitest with the same alias.
- **Mock mode**: `MOCK_MODE=auto` (default) serves any model whose providers have no keys with
  the offline mock provider (real images/videos/audio rendered locally with sharp + FFmpeg),
  so every feature works end-to-end with zero keys. `MOCK_MODE=always` for tests/CI.
  The LLM falls back to deterministic planners when `ANTHROPIC_API_KEY` is unset.
- **Claude**: `@anthropic-ai/sdk` 1.14 via `src/server/llm` only. Model `env.DIRECTOR_MODEL`
  (default `claude-opus-5-5`); thinking is adaptive (don't send `thinking: disabled` or
  `budget_tokens` — both 400 on this model); set `output_config.effort` explicitly
  (`high` planning, `medium` QA/editing, `low` prompt enhancement); structured outputs with
  `messages.parse` + `zodOutputFormat` (`@anthropic-ai/sdk/helpers/zod`); include the
  server-side refusal fallback (`betas: ["server-side-fallback-2026-07-01"], fallbacks: "default"`
  on the beta messages API) and always check `stop_reason` (`refusal`, `max_tokens`) before
  using output; no assistant prefill; no forced `tool_choice` (400). Stream when
  `max_tokens` is large. Verify every SDK call against `node_modules/@anthropic-ai/sdk` types.
  Skill reference (TypeScript): `/tmp/claude-0/bundled-skills/2.1.332/c57df34ad7732e115cb39c112ad8ad1d/claude-api/typescript/claude-api/` (README.md, tool-use.md, streaming.md).

## 2. Directory map & ownership (work packages)

Shared, already written (change only if your WP truly needs it, and keep signatures):
`src/server/{env,boot,http,notimpl}.ts`, `src/server/db/*`, `src/server/storage/*`,
`src/server/security/*`, `src/server/events/*`, `src/server/jobs/{queue,worker,registry,types,index}.ts`,
`src/server/credits/*`, `src/server/auth/*`, `src/server/apikeys/*`, `src/server/providers/{types,registry,index}.ts`,
`src/lib/{ids,types,api,timeline,director}/*`, `src/lib/models/{types,index}.ts`, `src/lib/models/routes/index.ts`.

**Contract stubs** (exported signatures + JSDoc are the spec; the owner replaces the bodies,
keeps names/signatures; other WPs import them freely):
`src/server/assets/index.ts`, `src/server/media/index.ts`, `src/server/generation/index.ts`,
`src/server/editor/index.ts`, `src/server/llm/index.ts`, `src/server/director/index.ts`.

| WP | Owns (create/modify freely) |
|---|---|
| **WP1 core-generation** | `src/server/{assets,media,generation}/**`, `src/server/providers/mock/**`, `src/server/jobs/handlers/{generation,media}.ts`, API: `src/app/api/v1/{generations,explore,uploads,assets,models,presets,me,credits}/**`, `src/app/api/{files,events}/**`, `src/app/api/webhooks/{fal,higgsfield,replicate}/**` |
| **WP2 catalog + providers A** | `src/lib/models/catalog.ts`, `src/lib/models/routes/{higgsfield,audio}.ts`, `src/lib/presets/**`, `src/server/providers/{fal,higgsfield,elevenlabs,replicate}/**`, voices helper `src/server/providers/elevenlabs/voices.ts` |
| **WP3 providers B + integrations** | `src/lib/models/routes/{direct,self-hosted}.ts`, `src/server/providers/{google,openai,runway,luma,kling,minimax,comfyui,mcp}/**`, `src/server/{credentials,mcp}/**`, API: `src/app/api/v1/{credentials,mcp}/**`, `src/app/api/mcp-oauth/**` |
| **WP4 director** | `src/server/{llm,director}/**`, `src/server/jobs/handlers/director.ts`, API: `src/app/api/v1/{productions,shots,watch}/**` |
| **WP5 editor-render-stream** | `src/server/editor/**`, `src/server/jobs/handlers/render.ts`, API: `src/app/api/v1/{timelines,renders}/**`, `src/app/api/stream/**` |
| **WP6 platform** | `src/server/{billing,characters,projects,notifications,admin}/**`, `src/server/jobs/handlers/maintenance.ts`, our MCP server `src/app/api/mcp/**` + `src/server/mcp-server/**`, API: `src/app/api/v1/{api-keys,billing,characters,projects,notifications,admin,openapi}/**`, `src/app/api/webhooks/stripe/**`, `scripts/seed.ts` |
| **UI-A shell + marketing** | `src/components/{shell,marketing}/**`, `src/app/(marketing)/**` (`/`, `/pricing`), `src/app/(auth)/**` (`/login`, `/signup`), `src/app/app/layout.tsx`, `src/app/app/page.tsx` (home), `src/app/explore/**` (Showcase), `src/app/{not-found,error,global-error}.tsx` |
| **UI-B create + media** | `src/components/{create,library,presets}/**`, `src/components/media/**` (keep `print-frame.tsx` API), `src/app/app/{image,video,moves,library}/**` |
| **UI-C director + editor + watch** | `src/components/{director,editor,player}/**`, `src/app/app/{director,channels,edit}/**`, `src/app/watch/**`, `src/app/embed/**` |
| **UI-D tools + account** | `src/components/{tools,account,admin,docs,integrations}/**`, `src/app/app/{characters,voices,enhance,storyboards,templates,settings,billing,developers,notifications,integrations}/**`, `src/app/admin/**`, `src/app/docs/**` |
| **WP7 formats + channels + readiness** | `src/lib/director/format.ts`, `src/server/formats/**`, `src/server/jobs/handlers/formats.ts`, schema additions (formats, production_follows, productions.formatId/viewCount/followerCount), director prompt integration of FormatSpec, API: `src/app/api/v1/{formats,readiness,channels,inspiration}/**`, `src/app/api/v1/productions/[id]/follow/**`, `src/app/api/v1/watch/[id]/view/**` |
| **UI-E marquee + formats + dashboard** | `src/app/app/page.tsx` (dashboard), `src/components/{dashboard,marquee,formats}/**`, `src/app/app/{marquee,formats}/**`, `src/components/director/readiness-panel.tsx` |

Already built and shared by all UI packages (extend carefully, keep APIs): `src/components/ui/*`
(primitives), `src/components/providers`, `src/components/media/print-frame.tsx` (the signature
Print element), `src/lib/api/client.ts` (typed client + query keys `qk`), `src/hooks/use-live-events.ts`
(`useLiveInvalidation()` — mount once in the app shell), `src/hooks/use-me.ts`, `src/lib/auth-client.ts`,
`src/lib/utils.ts`, `src/lib/brand.ts`, `src/app/layout.tsx`, `src/app/globals.css` (tokens).

App routes: `/app` home, `/app/image`, `/app/video`, `/app/moves` (camera moves + effects),
`/app/library`, `/app/characters`, `/app/voices` (lip sync, talking avatar, TTS, music, SFX),
`/app/enhance` (upscale image/video, edit image, remove background, relight, face swap, try-on),
`/app/storyboards`, `/app/templates` (+ `/[slug]`), `/app/director` (+ `/new`, `/[id]`),
`/app/channels`, `/app/edit/[timelineId]`, `/app/settings` (`?tab=profile|providers|connections|developers`),
`/app/billing`, `/app/developers`, `/app/notifications`, `/app/integrations` (Integrations hub: Higgsfield account, MCP servers, model provider keys, API keys + Claude install, embeds), `/embed/[id]` (chromeless channel player), `/admin`, `/docs`, `/watch/[id]`, `/explore`.

If you need something from another WP that doesn't exist yet, code against the contract
stub / DTO and note it in your final report. **Do not install packages** — everything needed
is in `package.json` (ask in your report if something is truly missing). Do not touch files
owned by another WP except to fix a compile error you caused (say so in your report).

## 3. Generation flow (WP1, providers WP2/WP3)

1. `POST /api/v1/generations` → `createGeneration(userId, input)`: model lookup (`getModel`),
   kind check, inputs ownership check (assets belong to user or are public), presets expansion
   (`expandPrompt`), optional `enhancePrompt` (LLM) when `params.enhancePrompt`, cost via
   `estimateCredits`, route selection via `selectRoute()` (BYOK > platform > mock), debit
   (skip for byok/mock), insert `generations` row, enqueue `generation.run`
   (`refType: "generation"`, `refId`, dedupe by idempotency key).
2. `generation.run` handler (re-entrant): state machine `submit → poll → ingest → done`.
   Builds `ProviderRequest` (resolved inputs with localPath + signed appUrl) and
   `ProviderContext` (credentials, `dataUri`, `readInput`, `appUrlIsPublic` = APP_URL not
   localhost/127.x/private, `webhookUrl` = `${APP_URL}/api/webhooks/<provider>?job=<jobId>&sig=…`).
   Poll interval from adapter (`pollAfterMs`, default 4 s, back off to 15 s). On completion:
   download every output into storage (`createAssetFromUrl/File/Buffer`, source `generation`,
   `generationId`), set `outputAssetIds`, status `succeeded`, `publish(generation.updated)`.
   On permanent failure: status `failed`, `refundRef(userId, "generation", id)`, publish.
   Retryable provider errors retry via the job's attempts; on non-retryable failure of a
   real provider the runner may fail over once to the next configured route.
3. Webhook routes verify the signature/token and call `wakeJob(jobId)`.
4. `asset.process` job: probe (ffprobe/sharp) + thumbnail (webp, 512px) + poster (video).

Mock provider (WP1) must support **every TaskKind** with real media: images = sharp-rendered
SVG art seeded from the prompt hash (gradients, shapes, prompt caption, correct aspect ratio
and resolution); video = FFmpeg from start frame (or generated still) with motion matching
the camera preset (zoompan in/out, pan, orbit-ish rotate), crossfade to end frame when given,
drawtext caption, correct duration/aspect; extend = source + continuation; lipsync/avatar =
source + audio muxed; upscale = lanczos scale; TTS = FFmpeg tones/noise shaped by text length
(~14 chars/s) — also return word timings; music = generated chord-pad; SFX = filtered noise;
speech-to-text = echo text from metadata if known. Mock latency: 1–3 s via `pending` then
`completed` so the async path is exercised.

## 4. Model catalog & presets (WP2)

`BASE_MODELS` (catalog.ts) holds every model with fal routes. Other providers append routes
or provider-only models in `src/lib/models/routes/*.ts`. Use the late-2026 lineup from
`05-fal-catalog.md` §0/§9–§17 and `04` (Higgsfield-only models). Canonical ids (add more if
useful, keep these):

- **Video**: `kling-4`, `kling-4-flash`, `seedance-2.5`, `veo-3.1`, `veo-3.1-fast`,
  `gemini-omni-flash`, `wan-3.0`, `wan-2.7`, `minimax-h3-max`, `minimax-h3-turbo`, `ltx-2.3`,
  `pixverse-v6`, `luma-ray-3.2`, `vidu-q4`, `flux-3-video`, `grok-imagine-video`,
  `framepack`, `runway-gen-4.5` (Runway API), `runway-aleph` (v2v, Runway API),
  `higgsfield-cinema-studio-4` (Higgsfield REST), plus Higgsfield-only ids WP2 defines.
- **Image**: `nano-banana-pro`, `nano-banana-2`, `seedream-5.5`, `gpt-image-2`, `flux-3`,
  `ideogram-4.6`, `recraft-4.1`, `qwen-image-3`, `kling-image-4`, `higgsfield-soul`.
- **Tools**: `topaz-video-upscale`, `seedvr2-video-upscale`, `topaz-image-upscale`,
  `remove-background`, `relight`, `face-swap`, `virtual-try-on`, `inpaint` (pick the best fal
  endpoints), `sync-lipsync-3`, `omnihuman-2`, `kling-avatar-2`, `veed-fabric`.
- **Audio**: `elevenlabs-tts` (ElevenLabs direct + fal route), `elevenlabs-music`,
  `elevenlabs-sfx`, `elevenlabs-scribe` (speech-to-text), `mmaudio-v2` (video-to-audio),
  `mirelo-sfx-2`, `minimax-music-2.6`.

Every ModelDef: accurate `kinds`, `capabilities` (durations/aspects/resolutions/end frame/
native audio/dialogue/refs), `pricing` (credits ≈ provider $ × 100 × 1.3), `quality`, `speed`,
`strengths` (Director routing), `defaults`, `tags`. Mark Veo as at-risk in description if the
research says so. Presets (`src/lib/presets`): ≥60 camera motions (research §4.3 categories),
≥40 effects (§5.2), ≥30 image styles, transitions, and **apps/templates** (≥24, research §6) as
`AppTemplate { slug, name, description, category, kind, modelId, inputs: [{role,label,required}],
params, promptTemplate }` — exported as `APPS` from `src/lib/presets/apps.ts`. Each camera
preset carries `promptFragment` and, where a model family supports native camera params
(e.g. Kling/Higgsfield motion ids), `native[family]`. Generic names only (no "Soul", "DoP",
"Popcorn", etc. in UI-facing names).

## 5. Director (WP4)

Productions run as a re-entrant `director.tick` job per production (dedupe key
`director:<productionId>`), which inspects state and fans out child jobs; children wake it.

Stages (status shown in UI; each writes `production_messages` with role `director` and
kind `action`/`milestone` so the studio chat narrates what the AI is doing):

1. **Bible** (`planning`): Claude writes `StoryBible` from prompt/format/style/cast/language,
   honoring linked cast characters (characters table) and style reference images.
   Checkpoint `approveBible` → status `awaiting_approval`, `pendingApproval="bible"`.
2. **Casting** (`casting`): per bible character a turnaround/character sheet image (front,
   3/4, profile on neutral backdrop) via `createGeneration` (image model from settings or the
   best `consistency` model), per location an establishing plate; store in `castMap` /
   `locationMap`. Map voices: `voiceOverrides` > linked character voice > pick from the TTS
   provider's voice list by description (mock voices offline).
3. **Episode script** (`producing`): Claude writes `EpisodeScript` for episode N using the
   bible, `memory` (story so far, open threads), consumed steering notes
   (`production_messages` kind `steer` with `consumedAt` null → mark consumed), the camera
   preset catalog (ids + names), and the target duration (sum of shot durations ≈ target).
   Checkpoint `approveStoryboard` after keyframes if enabled.
4. **Shots** (parallel, ≤ `settings.concurrency`): for each shot, a `director.shot` child job:
   keyframe (if `continuity.fromPreviousShot` and the previous shot is ready → use its
   `lastFrameAssetId`; else image-edit with cast sheets + location plate as references) →
   clip via the routed video model (`needs` × model `strengths`, `settings.models.video`
   override, dialogue shots prefer `nativeDialogue` models; prefer *extend* endpoints for
   continuous takes when the model supports `extend-video`) → QA (L0 `detectVideoDefects`,
   then Claude vision on `sampleFrames` vs cast sheets → `QaVerdict`; retry with revised
   prompts up to `maxRetriesPerShot`, then fall back to another model, then accept best) →
   extract last frame. Dialogue: TTS per line with the character's voice (word timings),
   lipsync pass on close dialogue shots when the model lacks native dialogue; SFX per shot.
5. **Edit** (`editing`): `autoEdit()` builds a `Timeline`: shot order, trims (QA trims,
   warm-up frames), transitions from specs, dialogue clips aligned to shots (J/L cuts),
   music bed per scene (music model from `bible.music` + scene `musicCue`) with
   `duckUnderDialogue`, SFX, subtitles from dialogue timings, title card. Then self-review
   passes (`settings.selfEdit.passes`): render a preview, make a contact sheet, Claude returns
   `EditReview`; apply `changes` (trim/remove/reorder/transition/regenerate_shot) and
   re-render. Checkpoint `approveCut`.
6. **Publish** (`publishing`): `renderTimeline` (final settings) → episode `renderAssetId`,
   subtitles asset; `publishToStream()` appends to the live HLS channel; summarize episode
   into `memory` (`EpisodeSummary`); notify.
7. **Continue**: `one_shot` → `completed` + `endStream`. `series` → next episode until
   `maxEpisodes`. `infinite` → keep going until stopped, budget hit, or credits exhausted.
   Always plan episode N+1 while episode N renders ("render ahead") so the channel doesn't stall.

Controls: pause (no new child jobs; running ones finish), resume, stop (cancel jobs by ref,
end stream), steer (message → consumed by next plan; `remaining_shots` re-plans unstarted
shots), approve checkpoints, regenerate shot (re-runs `director.shot` then re-edit/re-publish
of that episode if already published → new version appended as a "director's cut").
Budget: every generation debits the user's wallet normally; track `spentCredits`; stop at
`budgetCredits`. Without Claude: a deterministic template planner (beats → scenes → shots
from the prompt, using presets) and an always-accept QA, so mock runs complete.

## 6. Editor, renderer, live channel (WP5)

- `renderTimeline()` (from `07-oss` §8): normalize each visual clip to a mezzanine
  (`-r fps`, scale+pad/crop to WxH, yuv420p, constant audio 48 kHz stereo), chain `xfade`
  transitions (cut = concat), image clips via zoompan, overlay text clips (drawtext) and burn
  subtitles (ASS via libass) when requested; audio: video source audio + audio clips (adelay,
  atrim, volume, fades), music ducking via `sidechaincompress` keyed by the dialogue bus,
  two-pass `loudnorm` to the target; output H.264/AAC `+faststart` (and webm/mov options);
  sidecar `.vtt`/`.srt`. Stage renders for long timelines (chunk then concat) so 100+ clips
  work. Progress through `onProgress`.
- `render.timeline` job (heavy) updates `renders` + publishes `render.updated`.
- Live channel: `publishToStream()` encodes the episode to TS segments (fixed 2 s GOP,
  `-hls_time 6`), then appends to `streams/<productionId>/index.m3u8` (EVENT playlist,
  monotonic media sequence, `#EXT-X-DISCONTINUITY` between episodes, no ENDLIST until
  `endStream`). `GET /api/stream/<productionId>/<file>` serves playlist + segments (owner or
  public production; correct content types; no-cache for the playlist).

## 7. REST API contract (`/api/v1`, JSON, session cookie or `Authorization: Bearer evr_…`)

Shapes are in `src/lib/api/types.ts`. Lists return `Paginated<T>` (`?cursor=<iso>&limit=`).

| Method & path | Body / query | Returns | WP |
|---|---|---|---|
| GET `/me` | | `MeDTO` | 1 |
| GET `/credits/transactions` | cursor | `Paginated<CreditTransactionDTO>` | 1 |
| GET `/models` | `kind?`, `modality?` | `{ models: ModelSummaryDTO[] }` | 1 |
| GET `/presets` | `kind?` | `{ presets: Preset[], apps: AppTemplate[] }` | 1 |
| POST `/generations/estimate` | `{kind, modelId, params}` | `EstimateDTO` | 1 |
| POST `/generations` | `CreateGenerationInput` | 201 `GenerationDTO` | 1 |
| GET `/generations` | `modality?`, `kind?`, `projectId?`, cursor | `Paginated<GenerationDTO>` | 1 |
| GET/PATCH/DELETE `/generations/:id` | PATCH `{isPublic?, projectId?}` | `GenerationDTO` / `{ok}` | 1 |
| POST `/generations/:id/cancel` | | `{ok}` | 1 |
| POST/DELETE `/generations/:id/like` | | `{liked, likesCount}` | 1 |
| GET `/explore` (public) | `modality?`, `modelId?`, cursor | `Paginated<GenerationDTO>` | 1 |
| POST `/uploads` | multipart `file`, `projectId?` | 201 `AssetDTO` | 1 |
| GET `/assets` | `kind?`, `source?`, `projectId?`, cursor | `Paginated<AssetDTO>` | 1 |
| GET/DELETE `/assets/:id` | | `AssetDTO` / `{ok}` | 1 |
| GET `/api/files/<key>` | `exp`, `sig`, Range | bytes | 1 |
| GET `/api/events` | | SSE `data: AppEvent` (+ `: ping` every 20 s) | 1 |
| GET/PUT/DELETE `/credentials[/:provider]` | PUT `{fields}` | `CredentialDTO[]` / `CredentialDTO` | 3 |
| POST `/credentials/:provider/test` | | `{ok, message}` | 3 |
| GET/POST `/mcp/connections` | POST `{name,url,authType,bearerToken?}` | `McpConnectionDTO[]` / `McpConnectionDTO` | 3 |
| DELETE `/mcp/connections/:id`, POST `/mcp/connections/:id/sync` | | `{ok}` / `McpConnectionDTO` | 3 |
| GET `/mcp/connections/:id/authorize` | | 302 to provider OAuth | 3 |
| GET `/api/mcp-oauth/callback` | `code`, `state` | 302 `/app/settings?tab=connections` | 3 |
| POST `/productions` | `CreateProductionInput` | 201 `ProductionSummaryDTO` | 4 |
| GET `/productions` | cursor | `Paginated<ProductionSummaryDTO>` | 4 |
| GET/PATCH/DELETE `/productions/:id` | PATCH `{title?, isPublic?, settings?}` | `ProductionStateDTO` | 4 |
| POST `/productions/:id/{pause,resume,stop}` | | `{ok}` | 4 |
| POST `/productions/:id/approve` | `{checkpoint, edits?}` | `{ok}` | 4 |
| GET/POST `/productions/:id/messages` | POST `steerSchema` | `ProductionMessageDTO[]` / `ProductionMessageDTO` | 4 |
| POST `/shots/:id/regenerate` | `{videoPrompt?, keyframePrompt?, modelId?}` | `{ok}` | 4 |
| GET `/watch/:slugOrId` (public) | | `ProductionStateDTO` (read-only, `isOwner` false) | 4 |
| GET/POST `/timelines` | `productionId?` / `{name, data, productionId?, episodeId?}` | `TimelineDTO[]` / `TimelineDTO` | 5 |
| GET/PUT `/timelines/:id` | PUT `{data, version}` (409 on version mismatch) | `TimelineDTO` | 5 |
| POST `/timelines/:id/render` | `Partial<RenderSettings>` | 201 `RenderDTO` | 5 |
| GET `/renders/:id`, GET `/renders?timelineId=` | | `RenderDTO` / `RenderDTO[]` | 5 |
| GET `/api/stream/:productionId/:file` | | HLS playlist/segments | 5 |
| GET/POST `/projects`, PATCH/DELETE `/projects/:id` | | `ProjectDTO` | 6 |
| GET/POST `/characters`, GET/PATCH/DELETE `/characters/:id` | `{name, description, referenceAssetIds, voice?}` | `CharacterDTO` | 6 |
| POST `/characters/:id/sheet` | `{modelId?}` | `GenerationDTO` | 6 |
| GET/POST `/api-keys`, DELETE `/api-keys/:id` | POST `{name}` → `{key, ...ApiKeyDTO}` once | `ApiKeyDTO[]` | 6 |
| GET `/billing`, POST `/billing/checkout` | `{packId}` or `{planId}` | `BillingDTO` / `{url}` | 6 |
| POST `/api/webhooks/stripe` | raw body | 200 | 6 |
| GET `/notifications`, POST `/notifications/read` | `{ids?}` | `Paginated<NotificationDTO>` | 6 |
| GET `/admin/stats`, GET `/admin/jobs`, POST `/admin/jobs/:id/retry`, GET `/admin/users`, POST `/admin/users/:id/credits`, PUT `/admin/credentials/:provider` | | admin DTOs | 6 |
| GET `/openapi` | | OpenAPI 3.1 JSON for all of the above | 6 |
| `/api/mcp/mcp` (Streamable HTTP MCP server, Bearer API key) | tools: `list_models`, `estimate`, `generate_image`, `generate_video`, `generate_audio`, `get_generation`, `list_generations`, `create_production`, `get_production`, `steer_production`, `control_production`, `list_presets` | | 6 |

## 8. UI architecture (WP7–WP10)

- Route groups: `src/app/(marketing)` (`/`, `/pricing`), `src/app/(auth)` (`/login`,
  `/signup`), `src/app/explore`, `src/app/watch/[id]`, `src/app/app/**` (signed-in studio
  under one shell layout that calls `requireUser()`), `src/app/admin/**`, `src/app/docs/**`.
- Data: client components fetch with TanStack Query through `src/lib/api/client.ts`
  (typed `api.get/post/put/patch/del` + one function per endpoint returning the DTOs, errors
  thrown as `ApiError {status, code, message}`); `useLiveEvents()` (hooks) subscribes to
  `/api/events` once per tab and invalidates matching query keys (`["generation", id]`,
  `["generations"]`, `["production", id]`, `["me"]`…). Server components may call services
  directly for first paint.
- Design: follow `docs/design/DESIGN_SYSTEM.md` and the tokens in `globals.css` exactly.
  Primitives in `src/components/ui` (button, input, textarea, select, dialog, sheet,
  dropdown-menu, popover, tooltip, tabs, slider, switch, toggle-group, badge, skeleton,
  progress, scroll-area, separator, avatar, command, toast via sonner, empty-state,
  media components) built on `radix-ui` + `class-variance-authority` + `cn()`
  (`src/lib/utils.ts`). Icons: `lucide-react`. Motion: `motion/react`.
- Every page: loading, empty and error states; responsive to 390 px; keyboard accessible.

## 9. Verification (every WP)

- `pnpm typecheck` must pass for your files (ignore errors in files you don't own, but report them).
- `pnpm lint` clean for your files.
- Unit tests in `tests/unit/<wp>-*.test.ts` (vitest, `MOCK_MODE=always`, PGlite in a temp
  `DATA_DIR`) for your core logic. Run them.
- UI WPs: run `pnpm dev` on a free port with `MOCK_MODE=always`, sign up, exercise your pages
  with Playwright (`require('playwright')`, `chromium.launch()`), take screenshots at 1440 and
  390 widths, look at them, fix what's off. Don't leave dev servers running.
