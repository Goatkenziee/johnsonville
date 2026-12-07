# Deploying

The app is one Docker image (`Dockerfile`) that runs either the **web server** (`pnpm start`,
which can also run the job worker inside it) or a **worker** (`pnpm worker`). It needs:

- **Postgres** (`DATABASE_URL`) — migrations run automatically on boot.
- **Media storage**: a persistent disk (`STORAGE_DRIVER=local`, `DATA_DIR=/data`) when everything
  runs in one service, or an **S3-compatible bucket** (S3, Cloudflare R2, Railway Buckets, MinIO)
  when web and workers are separate services.
- **FFmpeg**: already in the image.
- Optional keys: `ANTHROPIC_API_KEY` (Director/QA/auto-edit), provider keys (`FAL_KEY`,
  `HIGGSFIELD_API_KEY` + `HIGGSFIELD_API_SECRET`, `ELEVENLABS_API_KEY`, …), Stripe. Without
  provider keys every model runs on the offline mock provider so the app is still fully usable.
- `YOUTUBE_API_KEY` (optional, YouTube Data API v3): lets "make videos like this" read a YouTube
  reference's title, description, tags and duration. Without it the format analyzer falls back to
  YouTube's keyless oEmbed endpoint (title, channel, thumbnail).

`/api/health` is the health check. `APP_URL` is detected from `RENDER_EXTERNAL_URL` /
`RAILWAY_PUBLIC_DOMAIN` when not set; set it explicitly once you add a custom domain.

## Recommendation: Railway

Railway is the better fit for this workload:

- **Bursty CPU**: FFmpeg renders and the Director's edit passes spike CPU for minutes, then idle.
  Railway bills by actual CPU/RAM usage and lets a service burst up to the plan limit, while
  Render bills a fixed instance size 24/7 (a 2 CPU / 4 GB "pro" worker runs all month).
- **Shared media storage built in**: Railway Storage Buckets (S3-compatible, private) let the web
  service and any number of workers share media. Render has no object storage, and its disks can't
  be shared between services, so scaling past one service on Render means adding R2/S3 yourself.
- **Scale workers independently**: add replicas of the worker service when the Director is busy.

Render is the simpler choice if you want a single file that creates everything (`render.yaml`
Blueprint) and predictable fixed pricing for a single instance.

## Railway (recommended)

1. **New project → Deploy from GitHub repo** → pick this repo. Railway reads `railway.json`
   (Dockerfile build, `pnpm start`, health check `/api/health`). Name the service `web`.
2. **+ New → Database → PostgreSQL.**
3. **+ New → Bucket** (Storage Bucket). Name it `media`.
4. On the **web** service → Variables, add:
   ```
   DATABASE_URL=${{Postgres.DATABASE_URL}}
   AWS_S3_BUCKET_NAME=${{media.BUCKET}}
   AWS_ENDPOINT_URL=${{media.ENDPOINT}}
   AWS_ACCESS_KEY_ID=${{media.ACCESS_KEY_ID}}
   AWS_SECRET_ACCESS_KEY=${{media.SECRET_ACCESS_KEY}}
   AWS_DEFAULT_REGION=${{media.REGION}}
   BETTER_AUTH_SECRET=<48+ random characters>
   ENCRYPTION_KEY=<openssl rand -base64 32>
   WORKER_MODE=external
   ADMIN_EMAILS=you@example.com
   ANTHROPIC_API_KEY=...        # optional, enables the AI Director's planning/QA/editing
   FAL_KEY=...                  # optional, real models (plus any other provider keys)
   YOUTUBE_API_KEY=...          # optional, richer YouTube metadata for format analysis
   ```
   Check the bucket's **Credentials** tab for the exact variable names it exposes and reference
   those (the app also accepts `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`,
   `S3_SECRET_ACCESS_KEY`, `S3_REGION`; set `S3_FORCE_PATH_STYLE=true` if the bucket uses
   path-style URLs). With a bucket configured, storage switches to S3 automatically.
5. **Settings → Networking → Generate domain** for the web service.
6. **Worker**: + New → GitHub repo (same repo) → name it `worker` → Settings → **Config-as-code
   path** `railway.worker.json` (starts `pnpm worker`, no public domain). Give it the same
   variables (use **Shared Variables** to avoid duplication). Add replicas when needed.
7. Sign up in the app with an `ADMIN_EMAILS` address to get the admin dashboard.

Single-service variant (cheapest): skip the bucket and the worker, add a **Volume** to the web
service mounted at `/data`, and set `WORKER_MODE=embedded`, `STORAGE_DRIVER=local`, `DATA_DIR=/data`.

## Render

1. Dashboard → **New → Blueprint** → pick this repo. `render.yaml` creates:
   - `cutprint` web service (Docker, `standard` plan, 25 GB disk at `/data`, embedded worker,
     health check `/api/health`, generated `BETTER_AUTH_SECRET` and `ENCRYPTION_KEY`);
   - `cutprint-db` Postgres (`basic-256mb`), wired to `DATABASE_URL`.
2. Fill in the keys you have when prompted (`ANTHROPIC_API_KEY`, `FAL_KEY`, …; all optional).
3. For long episodes or 1080p+ renders switch the plan to `pro` (2 CPU / 4 GB).

Scaling out on Render: create an S3/R2 bucket, set `STORAGE_DRIVER=s3` + the `S3_*` variables on
the web service, set `WORKER_MODE=external`, remove the disk, and add a Background Worker
(`type: worker`, same Dockerfile, `dockerCommand: pnpm worker`) with the same env vars.

## Docker Compose (any VPS)

```bash
cp .env.example .env
# In .env set BETTER_AUTH_SECRET (48+ random characters) and MINIO_ROOT_PASSWORD, e.g. from
#   openssl rand -base64 36
# then add provider keys (optional).
docker compose up --build -d
```

Runs Postgres, MinIO (S3), the web app on :3000 and two workers. Compose refuses to start
until both secrets are set, so no deployment runs on a shared default password. MinIO's
ports listen on this machine only, and media reaches browsers through the app's signed
`/api/files` links (`S3_SERVE_VIA_APP=true`), so set `APP_URL` to the address people use.

## Webhooks and callbacks

- Stripe: point a webhook at `https://<your-domain>/api/webhooks/stripe` and set `STRIPE_WEBHOOK_SECRET`.
- Provider webhooks (fal, Higgsfield, Replicate) are added automatically per request when
  `APP_URL` is public; polling works without them.
- Google / GitHub sign-in callback: `https://<your-domain>/api/auth/callback/<provider>`.
- MCP OAuth (e.g. connecting a Higgsfield account): `https://<your-domain>/api/mcp-oauth/callback`.
