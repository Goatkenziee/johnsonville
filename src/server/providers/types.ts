/**
 * Provider adapter contract. Every external (or mock) generation backend implements
 * ProviderAdapter. The generation worker (src/server/generation/run.ts) calls:
 *   submit() once  ->  poll() repeatedly (re-entrant job, no blocked worker slot)
 *   -> outputs are downloaded into our storage as assets -> credits settled.
 * Synchronous APIs may return { type: "completed" } straight from submit().
 */
import type {
  AspectRatio,
  GenerationParams,
  InputRole,
  ProviderId,
  Resolution,
  TaskKind,
} from "@/lib/types/generation";
import type { ModelDef, ModelRoute } from "@/lib/models/types";

/** A resolved input asset handed to adapters. */
export interface ResolvedInput {
  role: InputRole;
  assetId: string;
  kind: "image" | "video" | "audio" | "subtitle" | "document";
  mime: string;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  /** Absolute local path (always available; temp copy for S3). */
  localPath: string;
  /** Signed URL served by this app. Only reachable by the provider if APP_URL is public. */
  appUrl: string;
}

export interface ProviderRequest {
  kind: TaskKind;
  model: ModelDef;
  route: ModelRoute;
  params: GenerationParams;
  /** Prompt after preset expansion / enhancement (use this instead of params.prompt). */
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: AspectRatio;
  resolution?: Resolution;
  durationSec?: number;
  inputs: ResolvedInput[];
}

export interface ProviderContext {
  userId: string;
  generationId: string;
  /** Credential fields for this provider (from BYOK or platform env). */
  credentials: Record<string, string>;
  signal: AbortSignal;
  /** True when APP_URL is publicly reachable (not localhost) so providers can fetch app URLs. */
  appUrlIsPublic: boolean;
  /** Webhook URL providers may call on completion (wakes the polling job early). */
  webhookUrl: string;
  /** Read an input as bytes (for providers that need uploads / base64). */
  readInput(input: ResolvedInput): Promise<Buffer>;
  /** Base64 data URI for an input. */
  dataUri(input: ResolvedInput): Promise<string>;
  log(message: string, data?: unknown): void;
}

export interface ProviderOutput {
  kind: "image" | "video" | "audio" | "text" | "json";
  /** Remote URL to download (preferred), or inline bytes. */
  url?: string;
  data?: Buffer;
  /** Local file already produced (mock / local providers). */
  localPath?: string;
  mime?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  text?: string;
  json?: unknown;
}

export interface ProviderUsage {
  /** Provider-reported cost in USD if known. */
  costUsd?: number;
  units?: number;
}

export type SubmitResult =
  | { type: "pending"; externalId: string; state?: Record<string, unknown>; pollAfterMs?: number }
  | { type: "completed"; outputs: ProviderOutput[]; usage?: ProviderUsage };

export type PollResult =
  | {
      type: "pending";
      progress?: number;
      message?: string;
      pollAfterMs?: number;
      state?: Record<string, unknown>;
    }
  | { type: "completed"; outputs: ProviderOutput[]; usage?: ProviderUsage }
  | { type: "failed"; error: string; retryable?: boolean };

export interface CredentialField {
  key: string;
  label: string;
  secret: boolean;
  placeholder?: string;
  optional?: boolean;
  help?: string;
}

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  description: string;
  website: string;
  docsUrl?: string;
  credentialFields: CredentialField[];
  /** Platform env vars that configure this provider, e.g. ["FAL_KEY"]. */
  envVars: string[];
}

export interface ProviderAdapter {
  info: ProviderInfo;
  /** Platform-level credentials from env (null when not configured). */
  envCredentials(): Record<string, string> | null;
  submit(req: ProviderRequest, ctx: ProviderContext): Promise<SubmitResult>;
  poll(
    req: ProviderRequest,
    externalId: string,
    state: Record<string, unknown>,
    ctx: ProviderContext,
  ): Promise<PollResult>;
  cancel?(req: ProviderRequest, externalId: string, ctx: ProviderContext): Promise<void>;
  /** Cheap authenticated call to validate credentials (Settings "Test" button). */
  testCredentials?(credentials: Record<string, string>): Promise<{ ok: boolean; message?: string }>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public retryable = false,
    public status?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}
