/**
 * Database schema (Postgres / PGlite via Drizzle). Conventions:
 *  - ids are prefixed text ids from src/lib/ids.ts (Better Auth generates user/session ids)
 *  - JS property names are camelCase, columns snake_case
 *  - all timestamps are timestamptz
 *  - JSON columns are typed with $type<...>() using the isomorphic schemas in src/lib
 * After editing: `pnpm db:generate` creates a migration in ./drizzle.
 */
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type {
  AssetKind,
  BillingMode,
  GenerationParams,
  GenerationStatus,
  InputRef,
  ProviderId,
  TaskKind,
} from "@/lib/types/generation";
import type {
  EditReview,
  EpisodeScript,
  ProductionFormat,
  ProductionMode,
  ProductionSettings,
  ProductionStatus,
  QaVerdict,
  QualityTier,
  ShotSpec,
  StoryBible,
  StoryMemory,
} from "@/lib/director/schema";
import type { RenderSettings, Timeline } from "@/lib/timeline/schema";
import type { FormatSourceMeta, FormatSpec } from "@/lib/director/format";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () => ts("updated_at").notNull().defaultNow();

// ---------------------------------------------------------------------------
// Better Auth core tables (+ admin plugin fields). JS keys must match Better Auth's
// field names; see src/server/auth.
// ---------------------------------------------------------------------------

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  // admin plugin
  role: text("role"),
  banned: boolean("banned"),
  banReason: text("ban_reason"),
  banExpires: ts("ban_expires"),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: ts("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    impersonatedBy: text("impersonated_by"),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: ts("access_token_expires_at"),
    refreshTokenExpiresAt: ts("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------
// Credits & billing
// ---------------------------------------------------------------------------

export type PlanId = "free" | "creator" | "pro" | "studio";

export const wallets = pgTable("wallets", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  balance: integer("balance").notNull().default(0),
  plan: text("plan").$type<PlanId>().notNull().default("free"),
  planRenewsAt: ts("plan_renews_at"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  updatedAt: updatedAt(),
});

export type CreditReason =
  | "signup_bonus"
  | "purchase"
  | "subscription"
  | "generation"
  | "production"
  | "render"
  | "refund"
  | "admin_grant"
  | "adjustment";

export const creditTransactions = pgTable(
  "credit_transactions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    reason: text("reason").$type<CreditReason>().notNull(),
    refType: text("ref_type"),
    refId: text("ref_id"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [
    index("credit_tx_user_idx").on(t.userId, t.createdAt),
    index("credit_tx_ref_idx").on(t.refType, t.refId),
  ],
);

export const stripeEvents = pgTable("stripe_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  processedAt: createdAt(),
});

// ---------------------------------------------------------------------------
// Library: projects, assets, characters
// ---------------------------------------------------------------------------

export const projects = pgTable(
  "projects",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    coverAssetId: text("cover_asset_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("projects_user_idx").on(t.userId)],
);

export type AssetSource = "upload" | "generation" | "render" | "derived" | "import" | "system";

export const assets = pgTable(
  "assets",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    kind: text("kind").$type<AssetKind>().notNull(),
    mime: text("mime").notNull(),
    storageKey: text("storage_key").notNull().unique(),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    width: integer("width"),
    height: integer("height"),
    durationMs: integer("duration_ms"),
    fps: real("fps"),
    hasAudio: boolean("has_audio"),
    thumbnailKey: text("thumbnail_key"),
    posterKey: text("poster_key"),
    source: text("source").$type<AssetSource>().notNull(),
    generationId: text("generation_id"),
    productionId: text("production_id"),
    title: text("title"),
    isPublic: boolean("is_public").notNull().default(false),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    deletedAt: ts("deleted_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("assets_user_idx").on(t.userId, t.createdAt),
    index("assets_generation_idx").on(t.generationId),
    index("assets_production_idx").on(t.productionId),
  ],
);

export const characters = pgTable(
  "characters",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Canonical, model-ready visual description. */
    description: text("description").notNull().default(""),
    referenceAssetIds: jsonb("reference_asset_ids").$type<string[]>().notNull().default([]),
    /** Generated turnaround / character sheet image. */
    sheetAssetId: text("sheet_asset_id"),
    voice: jsonb("voice").$type<{ provider: "elevenlabs" | "mock"; voiceId: string; name?: string } | null>(),
    traits: jsonb("traits").$type<Record<string, string>>().notNull().default({}),
    /** Optional trained identity (LoRA) for providers that support it. */
    lora: jsonb("lora").$type<{ provider: ProviderId; url: string; trigger?: string } | null>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("characters_user_idx").on(t.userId)],
);

// ---------------------------------------------------------------------------
// Generations
// ---------------------------------------------------------------------------

export const generations = pgTable(
  "generations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    kind: text("kind").$type<TaskKind>().notNull(),
    modelId: text("model_id").notNull(),
    provider: text("provider").$type<ProviderId>(),
    endpoint: text("endpoint"),
    status: text("status").$type<GenerationStatus>().notNull().default("queued"),
    progress: real("progress").notNull().default(0),
    statusMessage: text("status_message"),
    prompt: text("prompt"),
    params: jsonb("params").$type<GenerationParams>().notNull().default({}),
    inputs: jsonb("inputs").$type<InputRef[]>().notNull().default([]),
    outputAssetIds: jsonb("output_asset_ids").$type<string[]>().notNull().default([]),
    error: text("error"),
    costCredits: integer("cost_credits").notNull().default(0),
    billing: text("billing").$type<BillingMode>().notNull().default("platform"),
    externalId: text("external_id"),
    parentId: text("parent_id"),
    batchId: text("batch_id"),
    appSlug: text("app_slug"),
    productionId: text("production_id"),
    shotId: text("shot_id"),
    idempotencyKey: text("idempotency_key"),
    isPublic: boolean("is_public").notNull().default(false),
    likesCount: integer("likes_count").notNull().default(0),
    createdAt: createdAt(),
    startedAt: ts("started_at"),
    completedAt: ts("completed_at"),
  },
  (t) => [
    index("generations_user_idx").on(t.userId, t.createdAt),
    index("generations_public_idx").on(t.isPublic, t.createdAt),
    index("generations_status_idx").on(t.status),
    index("generations_shot_idx").on(t.shotId),
    uniqueIndex("generations_idem_idx").on(t.userId, t.idempotencyKey),
  ],
);

export const likes = pgTable(
  "likes",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    generationId: text("generation_id")
      .notNull()
      .references(() => generations.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.generationId] })],
);

// ---------------------------------------------------------------------------
// Job queue (see src/server/jobs). Re-entrant handlers return "wait" to be re-claimed
// later without blocking a worker slot (used for polling slow provider jobs).
// ---------------------------------------------------------------------------

export type JobStatus = "queued" | "running" | "waiting" | "succeeded" | "failed" | "canceled";

export const jobs = pgTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    status: text("status").$type<JobStatus>().notNull().default("queued"),
    priority: integer("priority").notNull().default(0),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    /** Handler-managed state persisted between re-entrant runs. */
    state: jsonb("state").$type<Record<string, unknown>>(),
    result: jsonb("result").$type<unknown>(),
    error: text("error"),
    progress: real("progress").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    runs: integer("runs").notNull().default(0),
    runAt: ts("run_at").notNull().defaultNow(),
    lockedBy: text("locked_by"),
    lockedUntil: ts("locked_until"),
    userId: text("user_id"),
    parentJobId: text("parent_job_id"),
    refType: text("ref_type"),
    refId: text("ref_id"),
    dedupeKey: text("dedupe_key").unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    index("jobs_claim_idx").on(t.status, t.runAt),
    index("jobs_parent_idx").on(t.parentJobId),
    index("jobs_ref_idx").on(t.refType, t.refId),
  ],
);

// ---------------------------------------------------------------------------
// Director: productions -> episodes -> shots, plus the chat/activity log
// ---------------------------------------------------------------------------

export const productions = pgTable(
  "productions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("Untitled production"),
    logline: text("logline"),
    prompt: text("prompt").notNull(),
    format: text("format").$type<ProductionFormat>().notNull().default("short_film"),
    mode: text("mode").$type<ProductionMode>().notNull().default("one_shot"),
    status: text("status").$type<ProductionStatus>().notNull().default("draft"),
    statusMessage: text("status_message"),
    aspectRatio: text("aspect_ratio").notNull().default("16:9"),
    style: text("style"),
    qualityTier: text("quality_tier").$type<QualityTier>().notNull().default("standard"),
    targetEpisodeSeconds: integer("target_episode_seconds").notNull().default(60),
    maxEpisodes: integer("max_episodes"),
    budgetCredits: integer("budget_credits"),
    spentCredits: integer("spent_credits").notNull().default(0),
    autoApprove: boolean("auto_approve").notNull().default(true),
    /** Checkpoint currently awaiting user approval, if any. */
    pendingApproval: text("pending_approval").$type<"bible" | "storyboard" | "cut" | null>(),
    settings: jsonb("settings").$type<ProductionSettings>().notNull(),
    bible: jsonb("bible").$type<StoryBible | null>(),
    memory: jsonb("memory").$type<StoryMemory>().notNull().default({
      episodes: [],
      openThreads: [],
      facts: [],
      characterStates: {},
    }),
    /** bible character key -> cast character id / sheet asset id */
    castMap: jsonb("cast_map")
      .$type<Record<string, { characterId?: string; sheetAssetId?: string; voiceId?: string }>>()
      .notNull()
      .default({}),
    /** bible location key -> establishing reference image asset id */
    locationMap: jsonb("location_map").$type<Record<string, string>>().notNull().default({}),
    currentEpisode: integer("current_episode").notNull().default(0),
    coverAssetId: text("cover_asset_id"),
    isPublic: boolean("is_public").notNull().default(false),
    publicSlug: text("public_slug").unique(),
    streamStatus: text("stream_status").$type<"idle" | "live" | "ended">().notNull().default("idle"),
    lastError: text("last_error"),
    /** Storytelling format this production follows (formats.id or a built-in `builtin:<slug>`). */
    formatId: text("format_id"),
    viewCount: integer("view_count").notNull().default(0),
    followerCount: integer("follower_count").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("productions_user_idx").on(t.userId, t.createdAt),
    index("productions_public_idx").on(t.isPublic, t.followerCount),
  ],
);

export const productionFollows = pgTable(
  "production_follows",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    productionId: text("production_id")
      .notNull()
      .references(() => productions.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.productionId] }), index("production_follows_prod_idx").on(t.productionId)],
);

export type FormatStatus = "analyzing" | "ready" | "failed";
export type FormatSourcePlatform = "youtube" | "tiktok" | "upload" | "other";

/** Reusable storytelling formats learned from a reference video ("make videos like this"). */
export const formats = pgTable(
  "formats",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    sourceUrl: text("source_url"),
    sourcePlatform: text("source_platform").$type<FormatSourcePlatform>().notNull().default("other"),
    sourceAssetId: text("source_asset_id"),
    sourceMeta: jsonb("source_meta").$type<FormatSourceMeta>().notNull().default({}),
    spec: jsonb("spec").$type<FormatSpec | null>(),
    status: text("status").$type<FormatStatus>().notNull().default("analyzing"),
    error: text("error"),
    isPublic: boolean("is_public").notNull().default(false),
    usesCount: integer("uses_count").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("formats_user_idx").on(t.userId, t.createdAt), index("formats_public_idx").on(t.isPublic, t.usesCount)],
);

export type EpisodeStatus =
  | "planned"
  | "scripting"
  | "storyboarding"
  | "generating"
  | "audio"
  | "editing"
  | "rendering"
  | "published"
  | "failed";

export const episodes = pgTable(
  "episodes",
  {
    id: text("id").primaryKey(),
    productionId: text("production_id")
      .notNull()
      .references(() => productions.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    index: integer("index").notNull(),
    title: text("title"),
    synopsis: text("synopsis"),
    status: text("status").$type<EpisodeStatus>().notNull().default("planned"),
    script: jsonb("script").$type<EpisodeScript | null>(),
    timelineId: text("timeline_id"),
    renderAssetId: text("render_asset_id"),
    posterAssetId: text("poster_asset_id"),
    subtitlesAssetId: text("subtitles_asset_id"),
    musicAssetId: text("music_asset_id"),
    durationMs: integer("duration_ms"),
    reviews: jsonb("reviews").$type<EditReview[]>().notNull().default([]),
    /** HLS stream bookkeeping (segments appended for this episode). */
    hlsFirstSegment: integer("hls_first_segment"),
    hlsSegmentCount: integer("hls_segment_count"),
    error: text("error"),
    publishedAt: ts("published_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("episodes_prod_index_idx").on(t.productionId, t.index)],
);

export type ShotStatus =
  | "pending"
  | "keyframing"
  | "animating"
  | "reviewing"
  | "post" // lipsync / upscale / audio passes
  | "ready"
  | "failed"
  | "skipped";

export const shots = pgTable(
  "shots",
  {
    id: text("id").primaryKey(),
    productionId: text("production_id")
      .notNull()
      .references(() => productions.id, { onDelete: "cascade" }),
    episodeId: text("episode_id")
      .notNull()
      .references(() => episodes.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    index: integer("index").notNull(),
    sceneIndex: integer("scene_index").notNull().default(0),
    status: text("status").$type<ShotStatus>().notNull().default("pending"),
    spec: jsonb("spec").$type<ShotSpec>().notNull(),
    modelId: text("model_id"),
    keyframeAssetId: text("keyframe_asset_id"),
    clipAssetId: text("clip_asset_id"),
    /** Clip after post passes (lipsync etc.); what the editor uses. */
    finalAssetId: text("final_asset_id"),
    /** Last frame extracted from the final clip (continuity chaining). */
    lastFrameAssetId: text("last_frame_asset_id"),
    dialogueAssetIds: jsonb("dialogue_asset_ids").$type<string[]>().notNull().default([]),
    sfxAssetIds: jsonb("sfx_asset_ids").$type<string[]>().notNull().default([]),
    generationIds: jsonb("generation_ids").$type<string[]>().notNull().default([]),
    qa: jsonb("qa").$type<QaVerdict[]>().notNull().default([]),
    attempts: integer("attempts").notNull().default(0),
    trimInMs: integer("trim_in_ms"),
    trimOutMs: integer("trim_out_ms"),
    durationMs: integer("duration_ms"),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("shots_episode_idx").on(t.episodeId, t.index),
    index("shots_production_idx").on(t.productionId),
  ],
);

export type ProductionMessageRole = "user" | "director" | "system";
export type ProductionMessageKind =
  | "chat"
  | "steer"
  | "action"
  | "status"
  | "milestone"
  | "error"
  | "approval";

export const productionMessages = pgTable(
  "production_messages",
  {
    id: text("id").primaryKey(),
    productionId: text("production_id")
      .notNull()
      .references(() => productions.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    role: text("role").$type<ProductionMessageRole>().notNull(),
    kind: text("kind").$type<ProductionMessageKind>().notNull().default("chat"),
    content: text("content").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>(),
    /** For steering notes: when the planner incorporated it. */
    consumedAt: ts("consumed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("production_messages_idx").on(t.productionId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Editing & rendering
// ---------------------------------------------------------------------------

export const timelines = pgTable(
  "timelines",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    productionId: text("production_id"),
    episodeId: text("episode_id"),
    name: text("name").notNull().default("Untitled edit"),
    data: jsonb("data").$type<Timeline>().notNull(),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("timelines_user_idx").on(t.userId, t.updatedAt)],
);

export const renders = pgTable(
  "renders",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    timelineId: text("timeline_id").notNull(),
    timelineVersion: integer("timeline_version").notNull().default(1),
    productionId: text("production_id"),
    episodeId: text("episode_id"),
    status: text("status").$type<"queued" | "running" | "succeeded" | "failed" | "canceled">().notNull().default("queued"),
    progress: real("progress").notNull().default(0),
    settings: jsonb("settings").$type<RenderSettings>().notNull(),
    outputAssetId: text("output_asset_id"),
    subtitleAssetId: text("subtitle_asset_id"),
    error: text("error"),
    createdAt: createdAt(),
    startedAt: ts("started_at"),
    completedAt: ts("completed_at"),
  },
  (t) => [index("renders_user_idx").on(t.userId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Integrations: developer API keys, BYOK provider credentials, MCP connections
// ---------------------------------------------------------------------------

export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** First characters of the key, shown in the UI ("sk_live_ab12..."). */
    prefix: text("prefix").notNull(),
    /** sha256 hex of the full key. */
    hash: text("hash").notNull().unique(),
    scopes: jsonb("scopes").$type<string[]>().notNull().default(["*"]),
    lastUsedAt: ts("last_used_at"),
    expiresAt: ts("expires_at"),
    revokedAt: ts("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index("api_keys_user_idx").on(t.userId)],
);

export const providerCredentials = pgTable(
  "provider_credentials",
  {
    id: text("id").primaryKey(),
    /** null = platform-wide credential managed by an admin in the UI. */
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    provider: text("provider").$type<ProviderId>().notNull(),
    label: text("label"),
    /** AES-256-GCM encrypted JSON of the provider's credential fields. */
    secret: text("secret").notNull(),
    /** Non-secret hint for the UI, e.g. last 4 chars. */
    hint: text("hint"),
    status: text("status").$type<"unknown" | "ok" | "error">().notNull().default("unknown"),
    statusMessage: text("status_message"),
    lastCheckedAt: ts("last_checked_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("provider_credentials_user_provider_idx").on(t.userId, t.provider)],
);

export const mcpConnections = pgTable(
  "mcp_connections",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    authType: text("auth_type").$type<"none" | "bearer" | "oauth">().notNull().default("none"),
    /** Encrypted JSON: { bearerToken } or { tokens: OAuthTokens, codeVerifier, clientInformation } */
    secret: text("secret"),
    /** Non-secret OAuth bookkeeping (state param, discovered metadata URLs, expiry). */
    oauth: jsonb("oauth").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").$type<"pending" | "connected" | "error">().notNull().default("pending"),
    statusMessage: text("status_message"),
    toolsCache: jsonb("tools_cache").$type<Array<{ name: string; description?: string; inputSchema?: unknown }>>().notNull().default([]),
    /** Use this server's tools as a generation route in the Director / studio. */
    useForGeneration: boolean("use_for_generation").notNull().default(true),
    lastSyncedAt: ts("last_synced_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("mcp_connections_user_idx").on(t.userId)],
);

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

export const notifications = pgTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    href: text("href"),
    readAt: ts("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt)],
);

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: updatedAt(),
});

export type UserRow = typeof user.$inferSelect;
export type GenerationRow = typeof generations.$inferSelect;
export type AssetRow = typeof assets.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type ProductionRow = typeof productions.$inferSelect;
export type EpisodeRow = typeof episodes.$inferSelect;
export type ShotRow = typeof shots.$inferSelect;
export type TimelineRow = typeof timelines.$inferSelect;
export type RenderRow = typeof renders.$inferSelect;
export type CharacterRow = typeof characters.$inferSelect;
export type ProviderCredentialRow = typeof providerCredentials.$inferSelect;
export type FormatRow = typeof formats.$inferSelect;
export type McpConnectionRow = typeof mcpConnections.$inferSelect;
