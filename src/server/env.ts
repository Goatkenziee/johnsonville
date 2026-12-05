import "server-only";
import { z } from "zod";

/**
 * Server environment. Everything is optional except where noted so the app boots with
 * zero configuration (PGlite + local storage + mock providers). Add provider keys to
 * unlock real models. Read via `env` — never read process.env directly elsewhere.
 */
const bool = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((v) => v === "true" || v === "1");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // Public base URL of the app (used for auth callbacks, signed file URLs, webhooks).
  APP_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_APP_NAME: z.string().optional(),

  // Database: Postgres when DATABASE_URL is set, otherwise embedded PGlite in DATA_DIR.
  DATABASE_URL: z.string().optional(),
  DATA_DIR: z.string().default("./data"),
  AUTO_MIGRATE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),

  // Storage: local filesystem (DATA_DIR/storage) or any S3-compatible bucket (S3, R2, MinIO).
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PUBLIC_BASE_URL: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool,
  // Hand out this app's signed /api/files URLs instead of presigned bucket URLs, for a bucket
  // browsers can't reach directly (MinIO inside Docker Compose). S3_PUBLIC_BASE_URL still wins.
  S3_SERVE_VIA_APP: bool,

  // Auth
  BETTER_AUTH_SECRET: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  ADMIN_EMAILS: z.string().default(""),
  SIGNUP_CREDITS: z.coerce.number().int().min(0).default(500),

  // Encrypts BYOK provider keys and MCP tokens at rest (32-byte base64). Derived from
  // BETTER_AUTH_SECRET when unset (fine for dev; set explicitly in production).
  ENCRYPTION_KEY: z.string().optional(),

  // Worker: "embedded" runs the job loop inside the Next.js server (single-process dev /
  // small deploys), "external" expects `pnpm worker` processes, "off" disables processing.
  WORKER_MODE: z.enum(["embedded", "external", "off"]).default("embedded"),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(1),

  // Mock providers: "auto" = use the offline mock only for models with no configured
  // real provider; "always" = everything is mocked; "never" = fail when unconfigured.
  MOCK_MODE: z.enum(["auto", "always", "never"]).default("auto"),

  // Claude (Director, QA critic, auto-editor, prompt enhancer, assistant)
  ANTHROPIC_API_KEY: z.string().optional(),
  DIRECTOR_MODEL: z.string().default("claude-opus-5-5"),

  // YouTube Data API v3 (format analysis: richer title / description / tags / duration; oEmbed is the fallback)
  YOUTUBE_API_KEY: z.string().optional(),

  // Generation providers (platform-level keys; users can also bring their own in Settings)
  FAL_KEY: z.string().optional(),
  REPLICATE_API_TOKEN: z.string().optional(),
  HIGGSFIELD_API_KEY: z.string().optional(),
  HIGGSFIELD_API_SECRET: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  RUNWAYML_API_SECRET: z.string().optional(),
  LUMAAI_API_KEY: z.string().optional(),
  KLING_ACCESS_KEY: z.string().optional(),
  KLING_SECRET_KEY: z.string().optional(),
  MINIMAX_API_KEY: z.string().optional(),
  ELEVENLABS_API_KEY: z.string().optional(),
  COMFYUI_URL: z.string().optional(),
  COMFYUI_API_KEY: z.string().optional(),

  // Billing
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),

  // Media tooling
  FFMPEG_PATH: z.string().default("ffmpeg"),
  FFPROBE_PATH: z.string().default("ffprobe"),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).default(500),
});

export type Env = z.infer<typeof schema>;

/**
 * Platform conveniences: Render / Railway inject their own variable names. Map them onto
 * ours when ours are unset so deploys work with zero manual wiring.
 */
function withPlatformDefaults(src: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const e: Record<string, string | undefined> = { ...src };
  const set = (key: string, value: string | undefined) => {
    if (!e[key] && value) e[key] = value;
  };
  set("APP_URL", e.RENDER_EXTERNAL_URL);
  set("APP_URL", e.RAILWAY_PUBLIC_DOMAIN ? `https://${e.RAILWAY_PUBLIC_DOMAIN}` : undefined);
  // Railway Storage Buckets / any AWS-style S3 credentials.
  set("S3_BUCKET", e.AWS_S3_BUCKET_NAME ?? e.AWS_BUCKET_NAME);
  set("S3_ENDPOINT", e.AWS_ENDPOINT_URL_S3 ?? e.AWS_ENDPOINT_URL);
  set("S3_ACCESS_KEY_ID", e.AWS_ACCESS_KEY_ID);
  set("S3_SECRET_ACCESS_KEY", e.AWS_SECRET_ACCESS_KEY);
  set("S3_REGION", e.AWS_DEFAULT_REGION ?? e.AWS_REGION);
  if (!e.S3_FORCE_PATH_STYLE && (e.AWS_S3_URL_STYLE === "path" || e.AWS_S3_ADDRESSING_STYLE === "path")) {
    e.S3_FORCE_PATH_STYLE = "true";
  }
  if (!e.STORAGE_DRIVER && e.S3_BUCKET) e.STORAGE_DRIVER = "s3";
  return e;
}

function load(): Env {
  const parsed = schema.safeParse(withPlatformDefaults(process.env));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

export const env: Env = load();

export const isProduction = env.NODE_ENV === "production";

export const appName = env.NEXT_PUBLIC_APP_NAME ?? "Cutprint";

export function adminEmails(): string[] {
  return env.ADMIN_EMAILS.split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}
