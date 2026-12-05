import { z } from "zod";
import { BRAND } from "@/lib/brand";
import { createGenerationSchema, generationParamsSchema, TASK_KINDS } from "@/lib/types/generation";
import { createProductionSchema, steerSchema } from "@/lib/director/schema";
import { renderSettingsSchema, timelineSchema } from "@/lib/timeline/schema";
import { createProjectSchema, updateProjectSchema } from "@/server/projects";
import { createCharacterSchema, sheetRequestSchema, updateCharacterSchema } from "@/server/characters";
import { grantCreditsSchema, platformCredentialSchema } from "@/server/admin";

/**
 * OpenAPI 3.1 document for every `/api/v1` route (ARCHITECTURE §7). Request bodies are
 * generated from the same zod schemas the handlers validate with (JSON Schema 2020-12,
 * which OpenAPI 3.1 uses natively); response DTOs mirror `src/lib/api/types.ts`.
 */

type Json = Record<string, unknown>;

const fromZod = (schema: z.ZodType): Json => {
  const out = z.toJSONSchema(schema, { target: "draft-2020-12", io: "input", unrepresentable: "any" }) as Json;
  delete out.$schema;
  return out;
};

const ref = (name: string): Json => ({ $ref: `#/components/schemas/${name}` });
const str: Json = { type: "string" };
const strN: Json = { type: ["string", "null"] };
const int: Json = { type: "integer" };
const intN: Json = { type: ["integer", "null"] };
const num: Json = { type: "number" };
const bool: Json = { type: "boolean" };
const dt: Json = { type: "string", format: "date-time" };
const dtN: Json = { type: ["string", "null"], format: "date-time" };
const arr = (items: Json): Json => ({ type: "array", items });
const nullable = (s: Json): Json => ({ oneOf: [s, { type: "null" }] });
const obj = (properties: Record<string, Json>, required: string[] = Object.keys(properties)): Json => ({ type: "object", properties, required });
const paginated = (item: string): Json => obj({ items: arr(ref(item)), nextCursor: strN });
const anyObject: Json = { type: "object", additionalProperties: true };

const okSchema = obj({ ok: { const: true } });

const schemas: Record<string, Json> = {
  Error: obj({ error: obj({ code: str, message: str, details: {} }, ["code", "message"]) }),
  Ok: okSchema,
  Asset: obj({
    id: str,
    kind: { enum: ["image", "video", "audio", "subtitle", "document"] },
    mime: str,
    url: { type: "string", format: "uri", description: "Signed URL, usable directly in <img>/<video>/<audio>." },
    thumbnailUrl: strN,
    posterUrl: strN,
    width: intN,
    height: intN,
    durationMs: intN,
    sizeBytes: intN,
    title: strN,
    source: str,
    createdAt: dt,
  }),
  GenerationParams: fromZod(generationParamsSchema),
  Generation: obj({
    id: str,
    kind: { enum: [...TASK_KINDS] },
    modelId: str,
    modelName: str,
    provider: strN,
    status: { enum: ["queued", "running", "succeeded", "failed", "canceled"] },
    progress: num,
    prompt: strN,
    params: ref("GenerationParams"),
    inputs: arr(obj({ role: str, assetId: str })),
    outputs: arr(ref("Asset")),
    error: strN,
    costCredits: int,
    billing: { enum: ["platform", "byok", "mock", "free"] },
    isPublic: bool,
    likesCount: int,
    parentId: strN,
    appSlug: strN,
    createdAt: dt,
    completedAt: dtN,
  }),
  CreateGeneration: fromZod(createGenerationSchema),
  Estimate: obj({ credits: int, billing: { enum: ["platform", "byok", "mock"] }, provider: strN }),
  ProviderStatus: obj({ id: str, label: str, configured: bool, source: { enum: ["byok", "platform", null] } }),
  Me: obj({
    user: obj({ id: str, name: str, email: str, image: strN, role: str }),
    wallet: obj({ balance: int, plan: str }),
    providers: arr(ref("ProviderStatus")),
    llm: bool,
    mockMode: { enum: ["auto", "always", "never"] },
  }),
  CreditTransaction: obj({ id: str, delta: int, balanceAfter: int, reason: str, refType: strN, refId: strN, note: strN, createdAt: dt }),
  ModelSummary: {
    ...obj({
      id: str,
      name: str,
      vendor: str,
      family: str,
      modality: { enum: ["image", "video", "audio", "text"] },
      kinds: arr({ enum: [...TASK_KINDS] }),
      description: str,
      tags: arr(str),
      capabilities: anyObject,
      pricing: obj({ unit: str, credits: num }, ["unit", "credits"]),
      quality: int,
      speed: int,
      available: bool,
      billing: { enum: ["platform", "byok", "mock", "free"] },
      providers: arr(str),
    }),
    additionalProperties: true,
  },
  Preset: obj({ id: str, kind: { enum: ["camera", "effect", "style", "transition"] }, name: str, category: str, description: str, promptFragment: str }, ["id", "kind", "name", "category", "description", "promptFragment"]),
  AppTemplate: {
    ...obj({ slug: str, name: str, description: str, category: str, kind: str, modelId: str, inputs: arr(anyObject), params: anyObject, promptTemplate: str }),
    additionalProperties: true,
  },
  Project: obj({ id: str, name: str, description: strN, coverUrl: strN, assetCount: int, createdAt: dt, updatedAt: dt }),
  CreateProject: fromZod(createProjectSchema),
  UpdateProject: fromZod(updateProjectSchema),
  Character: obj({
    id: str,
    name: str,
    description: str,
    references: arr(ref("Asset")),
    sheet: nullable(ref("Asset")),
    voice: nullable(obj({ provider: str, voiceId: str, name: str }, ["provider", "voiceId"])),
    traits: { type: "object", additionalProperties: str },
    createdAt: dt,
    updatedAt: dt,
  }),
  CreateCharacter: fromZod(createCharacterSchema),
  UpdateCharacter: fromZod(updateCharacterSchema),
  CharacterSheetRequest: fromZod(sheetRequestSchema),
  CredentialField: obj({ key: str, label: str, secret: bool, placeholder: str, optional: bool, help: str }, ["key", "label", "secret"]),
  Credential: obj({
    provider: str,
    label: str,
    description: str,
    website: str,
    fields: arr(ref("CredentialField")),
    configured: bool,
    hint: strN,
    status: { enum: ["unknown", "ok", "error"] },
    statusMessage: strN,
    platformAvailable: bool,
  }),
  McpConnection: obj({
    id: str,
    name: str,
    url: str,
    authType: { enum: ["none", "bearer", "oauth"] },
    status: { enum: ["pending", "connected", "error"] },
    statusMessage: strN,
    toolCount: int,
    tools: arr(obj({ name: str, description: str }, ["name"])),
    useForGeneration: bool,
    lastSyncedAt: dtN,
    createdAt: dt,
  }),
  ApiKey: obj({ id: str, name: str, prefix: str, scopes: arr(str), lastUsedAt: dtN, createdAt: dt, revokedAt: dtN }),
  CreatedApiKey: {
    allOf: [ref("ApiKey"), obj({ key: { type: "string", description: "The full key. Shown once — store it now." } })],
  },
  Notification: obj({ id: str, type: str, title: str, body: strN, href: strN, readAt: dtN, createdAt: dt }),
  Plan: obj(
    {
      id: { enum: ["free", "creator", "pro", "studio"] },
      name: str,
      priceMonthlyUsd: num,
      creditsPerMonth: int,
      features: arr(str),
      highlighted: bool,
    },
    ["id", "name", "priceMonthlyUsd", "creditsPerMonth", "features"],
  ),
  CreditPack: obj({ id: str, name: str, credits: int, priceUsd: num, bonusPercent: num }, ["id", "name", "credits", "priceUsd"]),
  Billing: obj({
    wallet: obj({ balance: int, plan: str, planRenewsAt: dtN }),
    plans: arr(ref("Plan")),
    packs: arr(ref("CreditPack")),
    stripeEnabled: bool,
  }),
  CreateProduction: fromZod(createProductionSchema),
  Steer: fromZod(steerSchema),
  ProductionSummary: {
    ...obj({
      id: str,
      title: str,
      logline: strN,
      prompt: str,
      format: str,
      mode: { enum: ["one_shot", "series", "infinite"] },
      status: str,
      statusMessage: strN,
      aspectRatio: str,
      qualityTier: str,
      currentEpisode: int,
      episodeCount: int,
      publishedEpisodes: int,
      spentCredits: int,
      budgetCredits: intN,
      cover: nullable(ref("Asset")),
      isPublic: bool,
      publicSlug: strN,
      streamStatus: { enum: ["idle", "live", "ended"] },
      pendingApproval: { enum: ["bible", "storyboard", "cut", null] },
      createdAt: dt,
      updatedAt: dt,
    }),
  },
  ProductionMessage: obj({
    id: str,
    role: { enum: ["user", "director", "system"] },
    kind: { enum: ["chat", "steer", "action", "status", "milestone", "error", "approval"] },
    content: str,
    data: { type: ["object", "null"], additionalProperties: true },
    createdAt: dt,
  }),
  ProductionState: {
    ...obj({
      production: { allOf: [ref("ProductionSummary"), { type: "object", additionalProperties: true }] },
      bible: { type: ["object", "null"], additionalProperties: true },
      memory: anyObject,
      cast: arr(anyObject),
      locations: arr(anyObject),
      episodes: arr(anyObject),
      shots: arr(anyObject),
      messages: arr(ref("ProductionMessage")),
      stream: obj({ playlistUrl: strN, live: bool }),
      isOwner: bool,
    }),
    description: "Full production state: bible, cast, episodes (with render assets), shots (with QA verdicts) and messages.",
  },
  Timeline: fromZod(timelineSchema),
  RenderSettings: fromZod(renderSettingsSchema),
  TimelineDTO: obj({
    id: str,
    name: str,
    productionId: strN,
    episodeId: strN,
    data: ref("Timeline"),
    version: int,
    assets: { type: "object", additionalProperties: ref("Asset") },
    createdAt: dt,
    updatedAt: dt,
  }),
  Render: obj({
    id: str,
    timelineId: str,
    status: { enum: ["queued", "running", "succeeded", "failed", "canceled"] },
    progress: num,
    settings: ref("RenderSettings"),
    output: nullable(ref("Asset")),
    subtitles: nullable(ref("Asset")),
    error: strN,
    createdAt: dt,
    completedAt: dtN,
  }),
  AdminStats: obj({
    users: int,
    generations24h: int,
    failed24h: int,
    activeProductions: int,
    queue: { type: "object", additionalProperties: int },
    providers: arr(ref("ProviderStatus")),
  }),
  Job: obj({
    id: str,
    type: str,
    status: str,
    attempts: int,
    maxAttempts: int,
    progress: num,
    error: strN,
    userId: strN,
    refType: strN,
    refId: strN,
    runAt: dt,
    createdAt: dt,
    updatedAt: dt,
  }),
  AdminUser: obj({ id: str, name: str, email: str, role: str, balance: int, plan: str, createdAt: dt }),
  GrantCredits: fromZod(grantCreditsSchema),
  PlatformCredential: fromZod(platformCredentialSchema),
};

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

interface Op {
  summary: string;
  tag: string;
  body?: Json;
  bodyContentType?: string;
  query?: Array<{ name: string; schema: Json; description?: string }>;
  ok: Json | null;
  status?: number;
  public?: boolean;
  admin?: boolean;
}

const cursorQuery = [
  { name: "cursor", schema: { type: "string", format: "date-time" }, description: "nextCursor from the previous page" },
  { name: "limit", schema: { type: "integer", minimum: 1, maximum: 100, default: 30 } },
];
const modalityQ = { name: "modality", schema: { enum: ["image", "video", "audio"] } };
const kindQ = { name: "kind", schema: { enum: [...TASK_KINDS] } };
const okResp = ref("Ok");

const paths: Record<string, Partial<Record<"get" | "post" | "put" | "patch" | "delete", Op>>> = {
  "/me": { get: { tag: "Account", summary: "Current user, wallet and provider status", ok: ref("Me") } },
  "/credits/transactions": { get: { tag: "Account", summary: "Credit ledger", query: cursorQuery, ok: paginated("CreditTransaction") } },
  "/models": {
    get: {
      tag: "Catalog",
      summary: "Model catalog with availability for the caller",
      public: true,
      query: [kindQ, { name: "modality", schema: { enum: ["image", "video", "audio", "text"] } }],
      ok: obj({ models: arr(ref("ModelSummary")) }),
    },
  },
  "/presets": {
    get: {
      tag: "Catalog",
      summary: "Camera moves, effects, styles, transitions and apps",
      public: true,
      query: [{ name: "kind", schema: str, description: "Preset kind (camera|effect|style|transition) or a task kind" }],
      ok: obj({ presets: arr(ref("Preset")), apps: arr(ref("AppTemplate")) }),
    },
  },
  "/voices": {
    get: {
      tag: "Catalog",
      summary: "Text-to-speech voices the caller can use (account voices, else the standard set)",
      ok: obj({
        voices: arr(
          obj(
            {
              id: str,
              name: str,
              description: str,
              gender: { enum: ["male", "female", "neutral", null] },
              age: { enum: ["young", "middle_aged", "old", null] },
              accent: strN,
              useCase: strN,
              previewUrl: strN,
            },
            ["id", "name", "description", "gender", "age", "accent", "useCase", "previewUrl"],
          ),
        ),
        source: { enum: ["account", "default"] },
      }),
    },
  },
  "/generations/estimate": {
    post: { tag: "Generations", summary: "Estimate the credit cost", body: obj({ kind: { enum: [...TASK_KINDS] }, modelId: str, params: ref("GenerationParams") }, ["kind", "modelId"]), ok: ref("Estimate") },
  },
  "/generations": {
    post: { tag: "Generations", summary: "Start a generation", body: ref("CreateGeneration"), ok: ref("Generation"), status: 201 },
    get: { tag: "Generations", summary: "List your generations", query: [modalityQ, kindQ, { name: "projectId", schema: str }, ...cursorQuery], ok: paginated("Generation") },
  },
  "/generations/{id}": {
    get: { tag: "Generations", summary: "Get a generation", ok: ref("Generation") },
    patch: { tag: "Generations", summary: "Share or move a generation", body: obj({ isPublic: bool, projectId: strN }, []), ok: ref("Generation") },
    delete: { tag: "Generations", summary: "Delete a generation", ok: okResp },
  },
  "/generations/{id}/cancel": { post: { tag: "Generations", summary: "Cancel (refunds unused credits)", ok: okResp } },
  "/generations/{id}/like": {
    post: { tag: "Generations", summary: "Like", ok: obj({ liked: bool, likesCount: int }) },
    delete: { tag: "Generations", summary: "Unlike", ok: obj({ liked: bool, likesCount: int }) },
  },
  "/explore": {
    get: {
      tag: "Generations",
      summary: "Public feed",
      public: true,
      query: [{ name: "modality", schema: { enum: ["image", "video"] } }, { name: "modelId", schema: str }, ...cursorQuery],
      ok: paginated("Generation"),
    },
  },
  "/uploads": {
    post: {
      tag: "Assets",
      summary: "Upload a file",
      bodyContentType: "multipart/form-data",
      body: obj({ file: { type: "string", contentMediaType: "application/octet-stream" }, projectId: str }, ["file"]),
      ok: ref("Asset"),
      status: 201,
    },
  },
  "/assets": {
    get: {
      tag: "Assets",
      summary: "List your assets",
      query: [{ name: "kind", schema: str }, { name: "source", schema: str }, { name: "projectId", schema: str }, ...cursorQuery],
      ok: paginated("Asset"),
    },
  },
  "/assets/{id}": {
    get: { tag: "Assets", summary: "Get an asset", ok: ref("Asset") },
    delete: { tag: "Assets", summary: "Delete an asset", ok: okResp },
  },
  "/credentials": { get: { tag: "Integrations", summary: "Provider keys (never returns secrets)", ok: arr(ref("Credential")) } },
  "/credentials/{provider}": {
    get: { tag: "Integrations", summary: "One provider's key status", ok: ref("Credential") },
    put: { tag: "Integrations", summary: "Save your own provider key (encrypted)", body: obj({ fields: { type: "object", additionalProperties: str } }), ok: ref("Credential") },
    delete: { tag: "Integrations", summary: "Remove your provider key", ok: okResp },
  },
  "/credentials/{provider}/test": { post: { tag: "Integrations", summary: "Test a saved key", ok: obj({ ok: bool, message: str }) } },
  "/mcp/connections": {
    get: { tag: "Integrations", summary: "External MCP servers you connected", ok: arr(ref("McpConnection")) },
    post: {
      tag: "Integrations",
      summary: "Connect an external MCP server",
      body: obj({ name: str, url: { type: "string", format: "uri" }, authType: { enum: ["none", "bearer", "oauth"] }, bearerToken: str }, ["name", "url", "authType"]),
      ok: ref("McpConnection"),
    },
  },
  "/mcp/connections/{id}": { delete: { tag: "Integrations", summary: "Disconnect", ok: okResp } },
  "/mcp/connections/{id}/sync": { post: { tag: "Integrations", summary: "Refresh the tool list", ok: ref("McpConnection") } },
  "/mcp/connections/{id}/authorize": { get: { tag: "Integrations", summary: "Start OAuth (302 redirect)", ok: null, status: 302 } },
  "/productions": {
    post: { tag: "Director", summary: "Start a production", body: ref("CreateProduction"), ok: ref("ProductionSummary"), status: 201 },
    get: { tag: "Director", summary: "List your productions", query: cursorQuery, ok: paginated("ProductionSummary") },
  },
  "/productions/{id}": {
    get: { tag: "Director", summary: "Full production state", ok: ref("ProductionState") },
    patch: { tag: "Director", summary: "Rename / share / change settings", body: obj({ title: str, isPublic: bool, settings: anyObject }, []), ok: ref("ProductionState") },
    delete: { tag: "Director", summary: "Delete a production", ok: okResp },
  },
  "/productions/{id}/pause": { post: { tag: "Director", summary: "Pause", ok: okResp } },
  "/productions/{id}/resume": { post: { tag: "Director", summary: "Resume", ok: okResp } },
  "/productions/{id}/stop": { post: { tag: "Director", summary: "Stop for good", ok: okResp } },
  "/productions/{id}/approve": {
    post: { tag: "Director", summary: "Approve a checkpoint", body: obj({ checkpoint: { enum: ["bible", "storyboard", "cut"] }, edits: {} }, ["checkpoint"]), ok: okResp },
  },
  "/productions/{id}/messages": {
    get: { tag: "Director", summary: "Director chat log", ok: arr(ref("ProductionMessage")) },
    post: { tag: "Director", summary: "Steer the director", body: ref("Steer"), ok: ref("ProductionMessage") },
  },
  "/shots/{id}/regenerate": {
    post: { tag: "Director", summary: "Re-shoot a shot", body: obj({ videoPrompt: str, keyframePrompt: str, modelId: str }, []), ok: okResp },
  },
  "/watch/{id}": { get: { tag: "Director", summary: "Public production (by id or slug)", public: true, ok: ref("ProductionState") } },
  "/timelines": {
    get: { tag: "Editor", summary: "List timelines", query: [{ name: "productionId", schema: str }], ok: arr(ref("TimelineDTO")) },
    post: {
      tag: "Editor",
      summary: "Create a timeline",
      body: obj({ name: str, data: ref("Timeline"), productionId: str, episodeId: str }, ["name", "data"]),
      ok: ref("TimelineDTO"),
    },
  },
  "/timelines/{id}": {
    get: { tag: "Editor", summary: "Get a timeline", ok: ref("TimelineDTO") },
    put: { tag: "Editor", summary: "Save (409 on version mismatch)", body: obj({ data: ref("Timeline"), version: int }), ok: ref("TimelineDTO") },
  },
  "/timelines/{id}/render": { post: { tag: "Editor", summary: "Render to video", body: ref("RenderSettings"), ok: ref("Render"), status: 201 } },
  "/renders": { get: { tag: "Editor", summary: "Renders of a timeline", query: [{ name: "timelineId", schema: str }], ok: arr(ref("Render")) } },
  "/renders/{id}": { get: { tag: "Editor", summary: "Get a render", ok: ref("Render") } },
  "/projects": {
    get: { tag: "Projects", summary: "List projects", ok: arr(ref("Project")) },
    post: { tag: "Projects", summary: "Create a project", body: ref("CreateProject"), ok: ref("Project"), status: 201 },
  },
  "/projects/{id}": {
    get: { tag: "Projects", summary: "Get a project", ok: ref("Project") },
    patch: { tag: "Projects", summary: "Update a project", body: ref("UpdateProject"), ok: ref("Project") },
    delete: { tag: "Projects", summary: "Delete a project (its media stays in your library)", ok: okResp },
  },
  "/characters": {
    get: { tag: "Characters", summary: "List characters", ok: arr(ref("Character")) },
    post: { tag: "Characters", summary: "Create a character", body: ref("CreateCharacter"), ok: ref("Character"), status: 201 },
  },
  "/characters/{id}": {
    get: { tag: "Characters", summary: "Get a character", ok: ref("Character") },
    patch: { tag: "Characters", summary: "Update a character", body: ref("UpdateCharacter"), ok: ref("Character") },
    delete: { tag: "Characters", summary: "Delete a character", ok: okResp },
  },
  "/characters/{id}/sheet": {
    post: { tag: "Characters", summary: "Generate a turnaround sheet from the references", body: ref("CharacterSheetRequest"), ok: ref("Generation"), status: 201 },
  },
  "/api-keys": {
    get: { tag: "Developers", summary: "List API keys", ok: arr(ref("ApiKey")) },
    post: { tag: "Developers", summary: "Create an API key (the key is returned once)", body: obj({ name: str }), ok: ref("CreatedApiKey"), status: 201 },
  },
  "/api-keys/{id}": { delete: { tag: "Developers", summary: "Revoke an API key", ok: okResp } },
  "/billing": { get: { tag: "Billing", summary: "Wallet, plans and credit packs", ok: ref("Billing") } },
  "/billing/checkout": {
    post: {
      tag: "Billing",
      summary: "Start Stripe Checkout (browser session only)",
      body: { oneOf: [obj({ packId: str }), obj({ planId: { enum: ["free", "creator", "pro", "studio"] } })] },
      ok: obj({ url: { type: "string", format: "uri" } }),
    },
  },
  "/notifications": { get: { tag: "Account", summary: "Notifications", query: [{ name: "unread", schema: { enum: ["1", "true"] }, description: "Only unread" }, ...cursorQuery], ok: { allOf: [paginated("Notification"), obj({ unread: int }, [])] } } },
  "/notifications/read": { post: { tag: "Account", summary: "Mark read (all when ids omitted)", body: obj({ ids: arr(str) }, []), ok: obj({ ok: bool, updated: int }, ["ok"]) } },
  "/admin/stats": { get: { tag: "Admin", admin: true, summary: "Platform stats", ok: ref("AdminStats") } },
  "/admin/jobs": {
    get: {
      tag: "Admin",
      admin: true,
      summary: "Job queue",
      query: [{ name: "status", schema: str }, { name: "type", schema: str }, { name: "userId", schema: str }, ...cursorQuery],
      ok: paginated("Job"),
    },
  },
  "/admin/jobs/{id}/retry": { post: { tag: "Admin", admin: true, summary: "Retry a failed job", ok: ref("Job") } },
  "/admin/users": { get: { tag: "Admin", admin: true, summary: "Users", query: [{ name: "q", schema: str }, ...cursorQuery], ok: paginated("AdminUser") } },
  "/admin/users/{id}/credits": { post: { tag: "Admin", admin: true, summary: "Grant or remove credits", body: ref("GrantCredits"), ok: obj({ balance: int }) } },
  "/admin/credentials/{provider}": {
    get: { tag: "Admin", admin: true, summary: "Platform key status", ok: anyObject },
    put: { tag: "Admin", admin: true, summary: "Save the platform-wide provider key", body: ref("PlatformCredential"), ok: obj({ ok: bool, hint: strN }) },
    delete: { tag: "Admin", admin: true, summary: "Remove the platform key", ok: okResp },
  },
  "/openapi": { get: { tag: "Developers", summary: "This document", public: true, ok: anyObject } },
};

const errorResponses = (op: Op): Json => {
  const e = (description: string) => ({ description, content: { "application/json": { schema: ref("Error") } } });
  return {
    ...(op.body ? { "400": e("Invalid request") } : {}),
    ...(op.public ? {} : { "401": e("Not signed in / invalid API key") }),
    ...(op.admin ? { "403": e("Admins only") } : {}),
    "402": e("Insufficient credits"),
    "404": e("Not found"),
  };
};

export function buildOpenApiDocument(serverUrl: string): Json {
  const outPaths: Record<string, Json> = {};
  for (const [p, methods] of Object.entries(paths)) {
    const params = [...p.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: str }));
    const item: Json = params.length ? { parameters: params } : {};
    for (const [method, op] of Object.entries(methods)) {
      if (!op) continue;
      const status = String(op.status ?? 200);
      item[method] = {
        tags: [op.tag],
        summary: op.summary,
        operationId: `${method}${p.replace(/\{(\w+)\}/g, "By_$1").replace(/[^a-zA-Z0-9]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : ""))}`,
        ...(op.public ? { security: [{}, { bearerAuth: [] }, { sessionCookie: [] }] } : {}),
        ...(op.query ? { parameters: op.query.map((q) => ({ name: q.name, in: "query", required: false, schema: q.schema, ...(q.description ? { description: q.description } : {}) })) } : {}),
        ...(op.body ? { requestBody: { required: true, content: { [op.bodyContentType ?? "application/json"]: { schema: op.body } } } } : {}),
        responses: {
          [status]: op.ok ? { description: "Success", content: { "application/json": { schema: op.ok } } } : { description: "Redirect" },
          ...errorResponses(op),
        },
      };
    }
    outPaths[p] = item;
  }

  return {
    openapi: "3.1.0",
    jsonSchemaDialect: "https://json-schema.org/draft/2020-12/schema",
    info: {
      title: `${BRAND.name} API`,
      version: "1.0.0",
      description: [
        `Every image, video and audio model plus the AI Director, over one REST API. Authenticate with \`Authorization: Bearer evr_…\` (create keys at /app/developers) or a browser session.`,
        "Lists are paginated with `?cursor=<nextCursor>&limit=`. Errors are `{ error: { code, message, details? } }`; 402 means not enough credits.",
        "Generations are asynchronous: poll `GET /generations/{id}` or subscribe to `GET /api/events` (SSE).",
        `An MCP server with the same capabilities is at \`${serverUrl.replace(/\/api\/v1$/, "")}/api/mcp/mcp\` (Streamable HTTP, same API key).`,
      ].join("\n\n"),
    },
    servers: [{ url: serverUrl }],
    security: [{ bearerAuth: [] }, { sessionCookie: [] }],
    tags: ["Account", "Catalog", "Generations", "Assets", "Director", "Editor", "Projects", "Characters", "Integrations", "Developers", "Billing", "Admin"].map((name) => ({ name })),
    paths: outPaths,
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "evr_ API key" },
        sessionCookie: { type: "apiKey", in: "cookie", name: "better-auth.session_token" },
      },
      schemas,
    },
  };
}
