# Cutprint

**The film studio that never wraps.** Every leading image, video and audio model in one
studio, plus an AI Director: give it one line and it writes the script, casts the characters,
shoots and checks every shot, edits the episode on a real timeline, and keeps the story running
as a never-ending channel you can steer at any time.

## What's inside

- **Studio**: text/image-to-video and image generation across Kling, Seedance, Veo, Wan,
  MiniMax, LTX, Luma, Runway, Nano Banana, Seedream, GPT Image, FLUX and more; camera-move and
  effects presets; start/end frames; extend; upscale; edit image; relight; background removal;
  face swap; try-on; lip sync and talking avatars; voices, music and sound effects; characters
  with consistent identity; storyboards; one-click templates; library and projects; a public
  showcase with remix.
- **Director**: one prompt → story bible → cast sheets → episode script → shots (keyframe →
  clip, model routed per shot) → per-shot quality check (FFmpeg detectors + Claude vision, auto
  retake, never billed for rejects) → dialogue, music, SFX, subtitles → auto-edit on a
  multi-track timeline → self-review pass → render → appended to a live HLS channel. Series and
  endless modes plan the next episode while the current one renders. Steer it in chat, approve
  checkpoints, regenerate any shot, or open the cut in the timeline editor.
- **Providers**: fal.ai, Higgsfield API, Higgsfield account via MCP (OAuth), Replicate, Google
  (Veo / Gemini), OpenAI, Runway, Luma, Kling, MiniMax, ElevenLabs, self-hosted ComfyUI, and an
  offline preview provider so everything runs with zero keys. Users can bring their own keys.
- **Platform**: credits ledger with automatic refunds, Stripe checkout, REST API + OpenAPI,
  an MCP server so Claude can drive the studio, admin dashboard, Postgres job queue with
  workers you can scale out.

## Run it locally

Requirements: Node 22, pnpm 10, FFmpeg (with libass).

```bash
pnpm install
```

```bash
pnpm dev
```

Open http://localhost:3000 and sign up. With no configuration it uses embedded Postgres
(PGlite in `./data`), local file storage, an in-process job worker and the offline preview
provider. Copy `.env.example` to `.env.local` and add keys to switch on real models:

| Key | Unlocks |
|---|---|
| `ANTHROPIC_API_KEY` | the Director's writing, shot checks and self-editing (otherwise a template planner) |
| `FAL_KEY` | most video and image models |
| `ELEVENLABS_API_KEY` | voices, music, sound effects, transcription |
| `HIGGSFIELD_API_KEY` + `HIGGSFIELD_API_SECRET` | Higgsfield API models |
| `GEMINI_API_KEY`, `OPENAI_API_KEY`, `RUNWAYML_API_SECRET`, `LUMAAI_API_KEY`, `KLING_ACCESS_KEY` + `KLING_SECRET_KEY`, `MINIMAX_API_KEY`, `REPLICATE_API_TOKEN`, `COMFYUI_URL` | direct provider routes |
| `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` | paid plans and credit packs |

Set `ADMIN_EMAILS=you@example.com` before signing up to get the admin dashboard.

Other scripts:

```bash
pnpm test
```

```bash
pnpm worker
```

```bash
pnpm db:generate
```

## Deploy

Quickest start: one click creates the web service, the Postgres database and a media disk from
`render.yaml`. Connect your GitHub account to Render when it asks, put your email in
`ADMIN_EMAILS`, and add any API keys you have (all optional; without them every model runs as an
offline preview).

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Goatkenziee/johnsonville)

Railway is the better fit once you have real traffic (usage-based CPU for bursty renders,
built-in S3-compatible buckets so web and workers share media), and `docker compose up --build`
runs the full stack on any server. Step-by-step guides: [docs/DEPLOY.md](docs/DEPLOY.md).

## Connect Claude (MCP)

Create an API key in **Developers**, then:

```bash
claude mcp add --transport http cutprint https://<your-domain>/api/mcp/mcp --header "Authorization: Bearer <key>"
```

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): stack, modules, contracts, API
- [docs/design/DESIGN_SYSTEM.md](docs/design/DESIGN_SYSTEM.md): visual system
- [docs/DEPLOY.md](docs/DEPLOY.md): Railway, Render, Docker
- [docs/research/](docs/research/): provider and product research the build is based on
