/**
 * Typed browser client for /api/v1 (cookie session). One function per endpoint in
 * docs/ARCHITECTURE.md §7. Throws ApiError on non-2xx. Use with TanStack Query:
 *   useQuery({ queryKey: qk.generations({ modality: "video" }), queryFn: () => api.listGenerations({ modality: "video" }) })
 */
import type {
  AdminStatsDTO,
  ApiKeyDTO,
  AssetDTO,
  BillingDTO,
  CharacterDTO,
  CredentialDTO,
  CreditTransactionDTO,
  EstimateDTO,
  FormatDTO,
  GenerationDTO,
  JobDTO,
  McpConnectionDTO,
  MeDTO,
  ModelSummaryDTO,
  NotificationDTO,
  Paginated,
  ProductionMessageDTO,
  DirectorChatAcceptedDTO,
  DirectorChatInput,
  ProductionStateDTO,
  ProductionSummaryDTO,
  ProjectDTO,
  ReadinessDTO,
  RenderDTO,
  TimelineDTO,
  VoicesDTO,
} from "./types";
import type { CreateGenerationInput, GenerationParams, TaskKind } from "@/lib/types/generation";
import type { CreateProductionInput, ProductionSettings } from "@/lib/director/schema";
import type { RenderSettings, Timeline } from "@/lib/timeline/schema";
import type { Preset } from "@/lib/presets";
import type { CreateFormatInput, UpdateFormatInput } from "@/lib/director/format";
import type { StyleDTO } from "@/lib/director/styles";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;

function qs(q?: Query): string {
  if (!q) return "";
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
}

async function request<T>(method: string, path: string, body?: unknown, init?: RequestInit): Promise<T> {
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  // Absolute API paths ("/api/files/…") pass through; "/api-keys" is a v1 path, so match the slash.
  const res = await fetch(path.startsWith("/api/") ? path : `/api/v1${path}`, {
    method,
    credentials: "same-origin",
    headers: body && !isForm ? { "content-type": "application/json" } : undefined,
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    ...init,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: unknown } } | undefined)?.error;
    throw new ApiError(res.status, err?.code ?? "error", err?.message ?? `Request failed (${res.status})`, err?.details);
  }
  return data as T;
}

export const http = {
  get: <T>(path: string, q?: Query) => request<T>("GET", `${path}${qs(q)}`),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>("PUT", path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => request<T>("PATCH", path, body ?? {}),
  del: <T>(path: string) => request<T>("DELETE", path),
};

export interface AppTemplateDTO {
  slug: string;
  name: string;
  description: string;
  category: string;
  kind: TaskKind;
  modelId: string;
  inputs: Array<{ role: string; label: string; required?: boolean; accept?: string }>;
  params: Partial<GenerationParams>;
  promptTemplate: string;
  fields?: Array<{ key: string; label: string; type: "text" | "select"; options?: string[] }>;
}

/** Subset of OpenAPI 3.1 the docs page renders. */
export interface OpenApiDoc {
  info?: { title?: string; version?: string; description?: string };
  paths?: Record<string, Record<string, { summary?: string; description?: string; tags?: string[] }>>;
}

export const api = {
  // account
  me: () => http.get<MeDTO>("/me"),
  creditTransactions: (cursor?: string) => http.get<Paginated<CreditTransactionDTO>>("/credits/transactions", { cursor }),

  // catalog
  models: (q?: { kind?: TaskKind; modality?: "image" | "video" | "audio" }) =>
    http.get<{ models: ModelSummaryDTO[] }>("/models", q).then((r) => r.models),
  presets: (kind?: Preset["kind"]) => http.get<{ presets: Preset[]; apps: AppTemplateDTO[] }>("/presets", { kind }),

  // generations
  estimate: (body: { kind: TaskKind; modelId: string; params: GenerationParams }) =>
    http.post<EstimateDTO>("/generations/estimate", body),
  createGeneration: (body: CreateGenerationInput) => http.post<GenerationDTO>("/generations", body),
  listGenerations: (q?: {
    modality?: "image" | "video" | "audio";
    kind?: TaskKind;
    projectId?: string;
    status?: "queued" | "running" | "succeeded" | "failed" | "canceled";
    /** Hide takes the Director shot for productions (studio history only). */
    excludeProductions?: boolean;
    cursor?: string;
    limit?: number;
  }) =>
    http.get<Paginated<GenerationDTO>>("/generations", q),
  generation: (id: string) => http.get<GenerationDTO>(`/generations/${id}`),
  updateGeneration: (id: string, body: { isPublic?: boolean; projectId?: string | null }) =>
    http.patch<GenerationDTO>(`/generations/${id}`, body),
  deleteGeneration: (id: string) => http.del<{ ok: true }>(`/generations/${id}`),
  cancelGeneration: (id: string) => http.post<{ ok: true }>(`/generations/${id}/cancel`),
  like: (id: string) => http.post<{ liked: boolean; likesCount: number }>(`/generations/${id}/like`),
  unlike: (id: string) => http.del<{ liked: boolean; likesCount: number }>(`/generations/${id}/like`),
  explore: (q?: { modality?: "image" | "video"; modelId?: string; cursor?: string; limit?: number }) =>
    http.get<Paginated<GenerationDTO>>("/explore", q),

  // assets
  upload: (file: File | Blob, opts?: { projectId?: string; filename?: string }) => {
    const fd = new FormData();
    fd.append("file", file, opts?.filename ?? (file instanceof File ? file.name : "upload"));
    if (opts?.projectId) fd.append("projectId", opts.projectId);
    return request<AssetDTO>("POST", "/uploads", fd);
  },
  assets: (q?: { kind?: string; source?: string; projectId?: string; cursor?: string; limit?: number }) =>
    http.get<Paginated<AssetDTO>>("/assets", q),
  asset: (id: string) => http.get<AssetDTO>(`/assets/${id}`),
  deleteAsset: (id: string) => http.del<{ ok: true }>(`/assets/${id}`),

  // projects & characters
  projects: () => http.get<ProjectDTO[]>("/projects"),
  createProject: (body: { name: string; description?: string }) => http.post<ProjectDTO>("/projects", body),
  updateProject: (id: string, body: { name?: string; description?: string }) => http.patch<ProjectDTO>(`/projects/${id}`, body),
  deleteProject: (id: string) => http.del<{ ok: true }>(`/projects/${id}`),
  characters: () => http.get<CharacterDTO[]>("/characters"),
  character: (id: string) => http.get<CharacterDTO>(`/characters/${id}`),
  createCharacter: (body: { name: string; description: string; referenceAssetIds: string[]; voice?: CharacterDTO["voice"] }) =>
    http.post<CharacterDTO>("/characters", body),
  updateCharacter: (id: string, body: Partial<{ name: string; description: string; referenceAssetIds: string[]; voice: CharacterDTO["voice"] }>) =>
    http.patch<CharacterDTO>(`/characters/${id}`, body),
  deleteCharacter: (id: string) => http.del<{ ok: true }>(`/characters/${id}`),
  generateCharacterSheet: (id: string, body?: { modelId?: string }) => http.post<GenerationDTO>(`/characters/${id}/sheet`, body),

  // director
  createProduction: (body: Partial<CreateProductionInput> & { prompt: string }) => http.post<ProductionSummaryDTO>("/productions", body),
  productions: (cursor?: string) => http.get<Paginated<ProductionSummaryDTO>>("/productions", { cursor }),
  production: (id: string) => http.get<ProductionStateDTO>(`/productions/${id}`),
  updateProduction: (id: string, body: { title?: string; isPublic?: boolean; settings?: Partial<ProductionSettings> }) =>
    http.patch<ProductionStateDTO>(`/productions/${id}`, body),
  deleteProduction: (id: string) => http.del<{ ok: true }>(`/productions/${id}`),
  pauseProduction: (id: string) => http.post<{ ok: true }>(`/productions/${id}/pause`),
  resumeProduction: (id: string) => http.post<{ ok: true }>(`/productions/${id}/resume`),
  stopProduction: (id: string) => http.post<{ ok: true }>(`/productions/${id}/stop`),
  approveCheckpoint: (id: string, checkpoint: "bible" | "storyboard" | "cut", edits?: unknown) =>
    http.post<{ ok: true }>(`/productions/${id}/approve`, { checkpoint, edits }),
  productionMessages: (id: string) => http.get<ProductionMessageDTO[]>(`/productions/${id}/messages`),
  steer: (id: string, message: string, scope: "next_episode" | "current_episode" | "remaining_shots" = "next_episode") =>
    http.post<ProductionMessageDTO>(`/productions/${id}/messages`, { message, scope }),
  /** Talk to the Director: it edits / regenerates / re-cuts and replies in the production messages. */
  chat: (id: string, body: DirectorChatInput) => http.post<DirectorChatAcceptedDTO>(`/productions/${id}/chat`, body),
  styles: () => http.get<{ styles: StyleDTO[] }>("/styles"),
  voices: () => http.get<VoicesDTO>("/voices"),
  regenerateShot: (shotId: string, body: { videoPrompt?: string; keyframePrompt?: string; modelId?: string }) =>
    http.post<{ ok: true }>(`/shots/${shotId}/regenerate`, body),
  watch: (slugOrId: string) => http.get<ProductionStateDTO>(`/watch/${slugOrId}`),

  // formats ("make videos like this") + readiness
  formats: (cursor?: string) => http.get<Paginated<FormatDTO>>("/formats", { cursor }),
  format: (id: string) => http.get<FormatDTO>(`/formats/${encodeURIComponent(id)}`),
  createFormat: (body: CreateFormatInput) => http.post<FormatDTO>("/formats", body),
  updateFormat: (id: string, body: UpdateFormatInput) => http.patch<FormatDTO>(`/formats/${encodeURIComponent(id)}`, body),
  deleteFormat: (id: string) => http.del<{ ok: true }>(`/formats/${encodeURIComponent(id)}`),
  /** Start a production that follows the format; `body` overrides any production input (prompt required). */
  produceFormat: (id: string, body: Partial<CreateProductionInput> & { prompt: string }) =>
    http.post<ProductionSummaryDTO>(`/formats/${encodeURIComponent(id)}/produce`, body),
  readiness: (q?: { mode?: "film" | "series" | "short"; minutes?: number; formatId?: string; qualityTier?: "draft" | "standard" | "premium"; music?: boolean; dialogue?: boolean }) =>
    http.get<ReadinessDTO>("/readiness", q),

  // editor
  timelines: (productionId?: string) => http.get<TimelineDTO[]>("/timelines", { productionId }),
  timeline: (id: string) => http.get<TimelineDTO>(`/timelines/${id}`),
  createTimeline: (body: { name: string; data: Timeline; productionId?: string; episodeId?: string }) =>
    http.post<TimelineDTO>("/timelines", body),
  saveTimeline: (id: string, data: Timeline, version: number) => http.put<TimelineDTO>(`/timelines/${id}`, { data, version }),
  renderTimeline: (id: string, settings: Partial<RenderSettings>) => http.post<RenderDTO>(`/timelines/${id}/render`, settings),
  render: (id: string) => http.get<RenderDTO>(`/renders/${id}`),
  renders: (timelineId: string) => http.get<RenderDTO[]>("/renders", { timelineId }),

  // integrations
  credentials: () => http.get<CredentialDTO[]>("/credentials"),
  saveCredential: (provider: string, fields: Record<string, string>) => http.put<CredentialDTO>(`/credentials/${provider}`, { fields }),
  deleteCredential: (provider: string) => http.del<{ ok: true }>(`/credentials/${provider}`),
  testCredential: (provider: string) => http.post<{ ok: boolean; message?: string }>(`/credentials/${provider}/test`),
  mcpConnections: () => http.get<McpConnectionDTO[]>("/mcp/connections"),
  createMcpConnection: (body: { name: string; url: string; authType: "none" | "bearer" | "oauth"; bearerToken?: string }) =>
    http.post<McpConnectionDTO>("/mcp/connections", body),
  updateMcpConnection: (id: string, body: { name?: string; useForGeneration?: boolean; bearerToken?: string }) =>
    http.patch<McpConnectionDTO>(`/mcp/connections/${id}`, body),
  deleteMcpConnection: (id: string) => http.del<{ ok: true }>(`/mcp/connections/${id}`),
  syncMcpConnection: (id: string) => http.post<McpConnectionDTO>(`/mcp/connections/${id}/sync`),
  /** Full-page navigation target that starts the OAuth flow. */
  mcpAuthorizeUrl: (id: string) => `/api/v1/mcp/connections/${id}/authorize`,
  apiKeys: () => http.get<ApiKeyDTO[]>("/api-keys"),
  createApiKey: (name: string) => http.post<ApiKeyDTO & { key: string }>("/api-keys", { name }),
  revokeApiKey: (id: string) => http.del<{ ok: true }>(`/api-keys/${id}`),

  openapi: () => http.get<OpenApiDoc>("/openapi"),

  // billing & notifications
  billing: () => http.get<BillingDTO>("/billing"),
  checkout: (body: { packId: string } | { planId: string }) => http.post<{ url: string }>("/billing/checkout", body),
  notifications: (cursor?: string) => http.get<Paginated<NotificationDTO>>("/notifications", { cursor }),
  markNotificationsRead: (ids?: string[]) => http.post<{ ok: true }>("/notifications/read", { ids }),

  // admin
  adminStats: () => http.get<AdminStatsDTO>("/admin/stats"),
  adminJobs: (q?: { status?: string; type?: string; cursor?: string }) => http.get<Paginated<JobDTO>>("/admin/jobs", q),
  adminRetryJob: (id: string) => http.post<{ ok: true }>(`/admin/jobs/${id}/retry`),
  adminUsers: (q?: { q?: string; cursor?: string }) =>
    http.get<Paginated<{ id: string; name: string; email: string; role: string; balance: number; plan: string; createdAt: string }>>("/admin/users", q),
  adminGrantCredits: (userId: string, amount: number, note?: string) => http.post<{ balance: number }>(`/admin/users/${userId}/credits`, { amount, note }),
  adminPreviews: () =>
    http.get<{ targets: Array<{ id: string; type: "style" | "camera" | "effect"; name: string; description: string; rendered: boolean; mock: boolean | null; updatedAt: string | null; modelIds: string[] }> }>("/admin/previews"),
  adminGeneratePreviews: (body?: { only?: string[]; force?: boolean }) => http.post<{ jobId: string; targets: number }>("/admin/previews", body ?? {}),
  adminSaveCredential: (provider: string, fields: Record<string, string>) => http.put<{ ok: true }>(`/admin/credentials/${provider}`, { fields }),
};

/** Query keys shared by every page so live events can invalidate precisely. */
export const qk = {
  me: ["me"] as const,
  models: (q?: object) => ["models", q ?? {}] as const,
  presets: (kind?: string) => ["presets", kind ?? "all"] as const,
  styles: ["styles"] as const,
  voices: ["voices"] as const,
  generations: (q?: object) => ["generations", q ?? {}] as const,
  generation: (id: string) => ["generation", id] as const,
  explore: (q?: object) => ["explore", q ?? {}] as const,
  assets: (q?: object) => ["assets", q ?? {}] as const,
  projects: ["projects"] as const,
  characters: ["characters"] as const,
  productions: ["productions"] as const,
  production: (id: string) => ["production", id] as const,
  timeline: (id: string) => ["timeline", id] as const,
  renders: (timelineId: string) => ["renders", timelineId] as const,
  render: (id: string) => ["render", id] as const,
  credentials: ["credentials"] as const,
  mcp: ["mcp-connections"] as const,
  apiKeys: ["api-keys"] as const,
  billing: ["billing"] as const,
  notifications: ["notifications"] as const,
  credits: ["credit-transactions"] as const,
  formats: ["formats"] as const,
  format: (id: string) => ["format", id] as const,
  readiness: (q?: object) => ["readiness", q ?? {}] as const,
};
