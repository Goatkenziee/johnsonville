/**
 * Response DTOs for the REST API (/api/v1). Isomorphic: backend route handlers return
 * these shapes and the UI / MCP server consume them. Dates are ISO strings.
 * Changing a shape here is a contract change — update both sides.
 */
import type { AssetDTO, BillingMode, GenerationDTO, ProviderId, TaskKind } from "@/lib/types/generation";
import type { ModelDef } from "@/lib/models/types";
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
import type { FormatPlatform, FormatSourceMeta, FormatSpec } from "@/lib/director/format";

export type { AssetDTO, GenerationDTO };

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------

export interface ProviderStatusDTO {
  id: ProviderId;
  label: string;
  configured: boolean;
  source: "byok" | "platform" | null;
}

export interface MeDTO {
  user: { id: string; name: string; email: string; image: string | null; role: string };
  wallet: { balance: number; plan: string };
  providers: ProviderStatusDTO[];
  /** Claude is configured (Director planning / QA / prompt enhance use the LLM). */
  llm: boolean;
  mockMode: "auto" | "always" | "never";
}

export interface CreditTransactionDTO {
  id: string;
  delta: number;
  balanceAfter: number;
  reason: string;
  refType: string | null;
  refId: string | null;
  note: string | null;
  createdAt: string;
}

export interface ProjectDTO {
  id: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  assetCount: number;
  createdAt: string;
  updatedAt: string;
}

/** A text-to-speech voice the caller can pick (GET /voices). */
export interface VoiceDTO {
  id: string;
  name: string;
  description: string;
  gender: "male" | "female" | "neutral" | null;
  age: "young" | "middle_aged" | "old" | null;
  accent: string | null;
  useCase: string | null;
  /** Short sample clip from the voice provider, when it has one. */
  previewUrl: string | null;
}

export interface VoicesDTO {
  voices: VoiceDTO[];
  /** "account" = voices from the caller's (or platform's) ElevenLabs account; "default" = the standard voice set. */
  source: "account" | "default";
}

export interface CharacterDTO {
  id: string;
  name: string;
  description: string;
  references: AssetDTO[];
  sheet: AssetDTO | null;
  voice: { provider: string; voiceId: string; name?: string } | null;
  traits: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface CredentialFieldDTO {
  key: string;
  label: string;
  secret: boolean;
  placeholder?: string;
  optional?: boolean;
  help?: string;
}

export interface CredentialDTO {
  provider: ProviderId;
  label: string;
  description: string;
  website: string;
  docsUrl?: string;
  fields: CredentialFieldDTO[];
  /** The user's own key is saved. */
  configured: boolean;
  hint: string | null;
  status: "unknown" | "ok" | "error";
  statusMessage: string | null;
  /** A platform key exists, so the provider works even without the user's key. */
  platformAvailable: boolean;
}

export interface McpConnectionDTO {
  id: string;
  name: string;
  url: string;
  authType: "none" | "bearer" | "oauth";
  status: "pending" | "connected" | "error";
  statusMessage: string | null;
  toolCount: number;
  tools: Array<{ name: string; description?: string }>;
  useForGeneration: boolean;
  lastSyncedAt: string | null;
  createdAt: string;
}

export interface ApiKeyDTO {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface NotificationDTO {
  id: string;
  type: string;
  title: string;
  body: string | null;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface PlanDTO {
  id: "free" | "creator" | "pro" | "studio";
  name: string;
  priceMonthlyUsd: number;
  creditsPerMonth: number;
  features: string[];
  highlighted?: boolean;
}

export interface CreditPackDTO {
  id: string;
  name: string;
  credits: number;
  priceUsd: number;
  bonusPercent?: number;
}

export interface BillingDTO {
  wallet: { balance: number; plan: string; planRenewsAt: string | null };
  plans: PlanDTO[];
  packs: CreditPackDTO[];
  stripeEnabled: boolean;
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

/** ModelDef without provider routing internals + availability for the viewer. */
export type ModelSummaryDTO = Omit<ModelDef, "routes"> & {
  /** At least one route is configured (or the mock provider will serve it). */
  available: boolean;
  /** What would serve the next request: real provider, the user's key, or the offline mock. */
  billing: BillingMode;
  providers: ProviderId[];
};

export interface EstimateDTO {
  credits: number;
  billing: "platform" | "byok" | "mock";
  provider: string | null;
}

// ---------------------------------------------------------------------------
// Director
// ---------------------------------------------------------------------------

export interface ProductionSummaryDTO {
  id: string;
  title: string;
  logline: string | null;
  prompt: string;
  format: ProductionFormat;
  mode: ProductionMode;
  status: ProductionStatus;
  statusMessage: string | null;
  aspectRatio: string;
  qualityTier: QualityTier;
  currentEpisode: number;
  episodeCount: number;
  publishedEpisodes: number;
  spentCredits: number;
  budgetCredits: number | null;
  cover: AssetDTO | null;
  isPublic: boolean;
  publicSlug: string | null;
  streamStatus: "idle" | "live" | "ended";
  pendingApproval: "bible" | "storyboard" | "cut" | null;
  /** Storytelling format the production follows (formats.id or `builtin:<slug>`). */
  formatId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShotDTO {
  id: string;
  episodeId: string;
  index: number;
  sceneIndex: number;
  status: "pending" | "keyframing" | "animating" | "reviewing" | "post" | "ready" | "failed" | "skipped";
  spec: ShotSpec;
  modelId: string | null;
  keyframe: AssetDTO | null;
  clip: AssetDTO | null;
  final: AssetDTO | null;
  qa: QaVerdict[];
  attempts: number;
  durationMs: number | null;
  error: string | null;
  updatedAt: string;
}

export interface EpisodeDTO {
  id: string;
  index: number;
  title: string | null;
  synopsis: string | null;
  status:
    | "planned"
    | "scripting"
    | "storyboarding"
    | "generating"
    | "audio"
    | "editing"
    | "rendering"
    | "published"
    | "failed";
  script: EpisodeScript | null;
  timelineId: string | null;
  render: AssetDTO | null;
  poster: AssetDTO | null;
  subtitles: AssetDTO | null;
  durationMs: number | null;
  reviews: EditReview[];
  publishedAt: string | null;
  error: string | null;
  /** Length the user asked for (production.targetEpisodeSeconds). */
  targetSeconds: number;
  /** Seconds of picture already produced (sum of ready shot durations; final length once published). */
  producedSeconds: number;
  /** 0..1 weighted: script 10%, shots 70%, edit 10%, render 10%. */
  progress: number;
  /** Human label of the current stage ("Filming 3/8 shots"). */
  stage: string;
  shotsReady: number;
  shotsTotal: number;
}

export interface ProductionMessageDTO {
  id: string;
  role: "user" | "director" | "system";
  kind: "chat" | "steer" | "action" | "status" | "milestone" | "error" | "approval";
  content: string;
  /**
   * Free-form data. Chat action chips carry `{ tool, status: "running" | "done" | "failed",
   * assetIds?, episodeIndex? }`; user chat messages `{ chat: true, assetIds?, modelId? }`.
   */
  data: Record<string, unknown> | null;
  /** Assets referenced by `data.assetIds` / `data.renderAssetId` (images / clips shown inline in the chat). */
  assets?: AssetDTO[];
  createdAt: string;
}

/** POST /api/v1/productions/:id/chat */
export interface DirectorChatInput {
  message: string;
  /** Attached images / clips (references for the request). */
  assetIds?: string[];
  /** Model the user picked for this request (any catalog model). */
  modelId?: string;
}
export interface DirectorChatAcceptedDTO {
  messageId: string;
  jobId: string;
}

export interface CastMemberDTO {
  key: string;
  name: string;
  role: string;
  appearance: string;
  sheet: AssetDTO | null;
  voiceId: string | null;
  characterId: string | null;
}

export interface ProductionStateDTO {
  production: ProductionSummaryDTO & {
    settings: ProductionSettings;
    style: string | null;
    targetEpisodeSeconds: number;
    maxEpisodes: number | null;
    autoApprove: boolean;
    lastError: string | null;
  };
  bible: StoryBible | null;
  memory: StoryMemory;
  cast: CastMemberDTO[];
  locations: Array<{ key: string; name: string; description: string; plate: AssetDTO | null }>;
  episodes: EpisodeDTO[];
  shots: ShotDTO[];
  messages: ProductionMessageDTO[];
  stream: { playlistUrl: string | null; live: boolean };
  /** Viewer owns the production (controls enabled). */
  isOwner: boolean;
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

export interface TimelineDTO {
  id: string;
  name: string;
  productionId: string | null;
  episodeId: string | null;
  data: Timeline;
  version: number;
  /** Assets referenced by the timeline, keyed by id (signed URLs for preview). */
  assets: Record<string, AssetDTO>;
  createdAt: string;
  updatedAt: string;
}

export interface RenderDTO {
  id: string;
  timelineId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "canceled";
  progress: number;
  settings: RenderSettings;
  output: AssetDTO | null;
  subtitles: AssetDTO | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export interface AdminStatsDTO {
  users: number;
  generations24h: number;
  failed24h: number;
  activeProductions: number;
  queue: Record<string, number>;
  providers: ProviderStatusDTO[];
}

export interface JobDTO {
  id: string;
  type: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  progress: number;
  error: string | null;
  userId: string | null;
  refType: string | null;
  refId: string | null;
  runAt: string;
  createdAt: string;
  updatedAt: string;
}

/** Handy alias for UI code that filters model pickers by task. */
export type { TaskKind };

// ---------------------------------------------------------------------------
// Formats ("make videos like this") + readiness
// ---------------------------------------------------------------------------

export interface FormatDTO {
  /** `fmt_…` for user formats, `builtin:<slug>` for the starter library. */
  id: string;
  name: string;
  description: string | null;
  sourceUrl: string | null;
  sourcePlatform: FormatPlatform;
  sourceAssetId: string | null;
  sourceMeta: FormatSourceMeta;
  /** Null while status is "analyzing" or "failed". */
  spec: FormatSpec | null;
  status: "analyzing" | "ready" | "failed";
  error: string | null;
  isPublic: boolean;
  usesCount: number;
  /** True for the built-in starter library (read-only). */
  builtin: boolean;
  isOwner: boolean;
  thumbnailUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ReadinessStepKey = "story" | "images" | "video" | "dialogue" | "voices" | "music" | "sfx" | "lipsync" | "edit" | "render";

export interface ReadinessStepDTO {
  key: ReadinessStepKey;
  label: string;
  /** ready = a real model is configured; offline = only the offline mock can run it; missing = nothing can run it. */
  status: "ready" | "offline" | "missing";
  /** False when the chosen format / mode does not use this step (it is still reported). */
  required: boolean;
  /** The model that runs (ready) or the best model to unlock (offline / missing). */
  model: { id: string; name: string; provider: string } | null;
  why: string;
  /** Where to fix it: /app/integrations#providers or #mcp. Null when nothing to fix. */
  fixHref: string | null;
  /** Env var names (platform keys) that would unlock the step; users can also add keys in Integrations. */
  requiredKeys: string[];
}

export interface ReadinessDTO {
  mode: "film" | "series" | "short";
  minutes: number;
  formatId: string | null;
  steps: ReadinessStepDTO[];
  /** Estimated cost / time of producing `minutes` of finished video with the chosen models. */
  estimate: { credits: number; usdApprox: number; minutes: number };
  /** The whole pipeline can always run on the offline mock provider (for previews / tests). */
  offlinePossible: true;
  summary: { ready: number; offline: number; missing: number };
}
