# Launch checklist: accounts and API keys

Everything below is entered as environment variables on your host (Railway recommended, see
[DEPLOY.md](DEPLOY.md)) or, per user, in **Integrations** inside the app. Without keys the app
still runs end to end on the offline preview renderer, so you can demo it before signing up for
anything.

## 1. Must have (core product)

| Sign up | Env var(s) | What it powers | Notes |
|---|---|---|---|
| **Anthropic** (console.anthropic.com) | `ANTHROPIC_API_KEY` | The Director's brain: story bible, scripts, shot checks (vision), auto-editing, the chat you talk to while the movie builds, "make videos like this" format analysis | The app uses Claude Opus 5.5 by default (`DIRECTOR_MODEL`). Set a monthly spend limit in the console. |
| **fal.ai** | `FAL_KEY` | One key for most image + video models: Kling 4, Seedance 2.5, Veo 3.1, Wan 3, MiniMax H3, LTX, Luma Ray, Vidu, FLUX, Nano Banana Pro / 2, Seedream, GPT Image, upscalers, lip sync, MMAudio | The single most valuable key. Add prepaid credit; raise the concurrency tier as you grow. |
| **ElevenLabs** | `ELEVENLABS_API_KEY` | Character voices, narration, music, sound effects, transcription (subtitles) | Creator/Pro plan for commercial use and enough characters. |
| **Railway** (or Render) | — | Hosting: web app + workers + Postgres + storage bucket | See DEPLOY.md. |
| **Stripe** | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Plans and credit packs, automatic credit grants | Webhook URL: `https://<domain>/api/webhooks/stripe`. |
| **Domain** | `APP_URL` | Public URL (needed so providers can fetch inputs and send webhooks) | Point it at Railway. |

## 2. Strongly recommended

| Sign up | Env var(s) | Why |
|---|---|---|
| **Higgsfield API** (console.higgsfield.ai) | `HIGGSFIELD_API_KEY`, `HIGGSFIELD_API_SECRET` | Higgsfield's own models (Cinema Studio, Soul, DoP camera moves, Seedance via Higgsfield) with idempotent submits and webhooks. Users can also connect their **own Higgsfield account** in Integrations (OAuth via Higgsfield's MCP server, billed to their Higgsfield plan); that unlocks account-only models such as Veo 3.1, Nano Banana, GPT Image and Seedream through Higgsfield. |
| **Google AI Studio** | `GEMINI_API_KEY` | Direct Veo 3.1 and Nano Banana (Gemini image) routes; failover when fal is busy |
| **Google / GitHub OAuth apps** | `GOOGLE_CLIENT_ID/SECRET`, `GITHUB_CLIENT_ID/SECRET` | One-click sign-in. Callback: `https://<domain>/api/auth/callback/<provider>` |
| **YouTube Data API key** (Google Cloud console) | `YOUTUBE_API_KEY` | Better metadata when users paste a YouTube link into "Make videos like this" (works without it via oEmbed) |

## 3. Optional providers (more models, failover, price shopping)

`OPENAI_API_KEY` (GPT Image), `RUNWAYML_API_SECRET` (Runway Gen-4.x, Aleph), `LUMAAI_API_KEY`
(Ray), `KLING_ACCESS_KEY` + `KLING_SECRET_KEY` (Kling direct), `MINIMAX_API_KEY` (Hailuo / speech /
music), `REPLICATE_API_TOKEN` (long-tail open models). Note: OpenAI's Sora 2 API was shut down on
2026-09-24, so Sora isn't offered.

## 4. Self-hosted open models (optional, for lowest cost at scale)

The open long-video models (Wan 2.x/3, LTX-2, FramePack, SkyReels, MAGI) need 24–80 GB GPUs, so
they don't run inside the web app. Run **ComfyUI** on a GPU server (RunPod, Lambda, your own box)
with those models installed and set `COMFYUI_URL` (+ `COMFYUI_API_KEY` if you put it behind auth).
The app sends workflows to it like any other provider. Everything else the app needs is already
in `package.json` — there are no other repositories to download.

## 5. Before launch

- Set `BETTER_AUTH_SECRET` (48+ random characters) and `ENCRYPTION_KEY` (`openssl rand -base64 32`).
- Set `ADMIN_EMAILS` to your email, then sign up with it to get the admin dashboard.
- Set `MOCK_MODE=never` in production once real keys are in, so nobody gets offline previews by accident.
- In Admin → Previews, run "Generate style previews" once so every style and preset shows a real sample video
  (or run `pnpm previews` on a worker box; `--force` re-renders, `--only style:anime,preset:<id>` limits it).
  It renders every visual style (a 4–6 s clip, or a narrated stills montage for the stills styles), the top 24
  camera moves and the top 12 effects with the best configured models, billed to the admin account that starts
  it (roughly 52 generations — check the estimate against your provider credit first). Without keys it renders
  preview cards instead, so you can see the pipeline work; re-run it after adding keys. Results are served to
  everyone by `GET /api/v1/styles` and `GET /api/v1/presets` (`previewUrl`).
- Set provider spend limits (Anthropic, fal, ElevenLabs) and Stripe prices that keep a margin over provider cost (the catalog's credit prices assume ~30% margin).
- Terms of service + content policy: users must own or have rights to reference videos they upload; generated likenesses of real people need consent.
