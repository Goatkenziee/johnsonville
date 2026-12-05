import "server-only";
/**
 * Production readiness: for every step of the pipeline, which model would run it for this
 * user right now (real provider key / BYOK / MCP connection), or whether only the offline
 * mock can, and exactly which keys / integrations unlock the best model. Powers
 * GET /api/v1/readiness and the "Ready for a full-length film?" panel.
 */
import { estimateCredits, listModels, type ModelDef } from "@/lib/models";
import type { TaskKind } from "@/lib/types/generation";
import type { QualityTier } from "@/lib/director/schema";
import type { FormatSpec } from "@/lib/director/format";
import type { ReadinessDTO, ReadinessStepDTO, ReadinessStepKey } from "@/lib/api/types";
import { env } from "@/server/env";
import { llmAvailable } from "@/server/llm";
import { getProvider, selectRoute } from "@/server/providers/registry";
import { notFound } from "@/server/http";
import { resolveFormat } from "./index";

export interface ReadinessQuery {
  mode: "film" | "series" | "short";
  minutes?: number;
  formatId?: string | null;
  qualityTier?: QualityTier;
  /** false: the production is made without a score. */
  music?: boolean;
  /** false: no spoken lines (no voices, narration or lip-sync), as the Director skips them. */
  dialogue?: boolean;
}

const PROVIDERS_HREF = "/app/integrations#providers";
const MCP_HREF = "/app/integrations#mcp";
const TIER_WEIGHTS: Record<QualityTier, { quality: number; speed: number }> = {
  draft: { quality: 1, speed: 2 },
  standard: { quality: 2, speed: 1 },
  premium: { quality: 3, speed: 0.4 },
};
/** How many top-ranked candidates per step are probed for a configured route. */
const CANDIDATES = 14;

interface StepDef {
  key: ReadinessStepKey;
  label: string;
  kinds: TaskKind[];
  strengths?: string[];
  /** Extra model filter (e.g. native dialogue). */
  accept?: (m: ModelDef) => boolean;
}

const MODEL_STEPS: StepDef[] = [
  { key: "images", label: "Images (character sheets, keyframes)", kinds: ["text-to-image", "image-edit"], strengths: ["consistency", "character"] },
  { key: "video", label: "Video clips", kinds: ["image-to-video", "text-to-video"], strengths: ["character", "action", "photoreal"] },
  { key: "dialogue", label: "On-screen speech (native lip-sync)", kinds: ["image-to-video", "text-to-video"], strengths: ["dialogue"], accept: (m) => !!m.capabilities.nativeDialogue },
  { key: "voices", label: "Voices (narration & dialogue TTS)", kinds: ["text-to-speech"] },
  { key: "music", label: "Music score", kinds: ["music"] },
  { key: "sfx", label: "Sound effects", kinds: ["sound-effect", "video-to-audio"] },
  { key: "lipsync", label: "Lip-sync pass", kinds: ["lipsync"] },
];

function rank(def: StepDef, tier: QualityTier): Array<{ model: ModelDef; kind: TaskKind }> {
  const w = TIER_WEIGHTS[tier];
  const out: Array<{ model: ModelDef; kind: TaskKind; score: number }> = [];
  for (const model of listModels()) {
    if (def.accept && !def.accept(model)) continue;
    const kind = def.kinds.find((k) => model.kinds.includes(k));
    if (!kind) continue;
    let score = model.quality * w.quality + model.speed * w.speed - def.kinds.indexOf(kind);
    for (const s of def.strengths ?? []) if (model.strengths?.includes(s as NonNullable<ModelDef["strengths"]>[number])) score += 2;
    out.push({ model, kind, score });
  }
  return out.sort((a, b) => b.score - a.score || b.model.quality - a.model.quality).map(({ model, kind }) => ({ model, kind }));
}

/** Env vars (platform keys) of the providers that serve `model`, first routes first. */
function keysFor(model: ModelDef, kind: TaskKind): { keys: string[]; href: string } {
  const providers: string[] = [];
  for (const r of model.routes) {
    if (r.kinds && !r.kinds.includes(kind)) continue;
    if (!providers.includes(r.provider)) providers.push(r.provider);
  }
  const real = providers.filter((p) => p !== "mock");
  const keys = [...new Set(real.slice(0, 2).flatMap((p) => getProvider(p as never)?.info.envVars ?? []))];
  const mcpOnly = real.length > 0 && real.every((p) => p === "mcp");
  return { keys, href: mcpOnly ? MCP_HREF : PROVIDERS_HREF };
}

function firstProvider(model: ModelDef, kind: TaskKind): string {
  return model.routes.find((r) => (!r.kinds || r.kinds.includes(kind)) && r.provider !== "mock")?.provider ?? "mock";
}

interface Resolved {
  /** Best model the user can run for real, if any. */
  real: { model: ModelDef; kind: TaskKind; provider: string; byok: boolean } | null;
  /** Best model overall (what adding keys would unlock). */
  ideal: { model: ModelDef; kind: TaskKind } | null;
  /** Something (the offline mock) can run it. */
  mock: boolean;
}

async function resolveStep(userId: string, def: StepDef, tier: QualityTier): Promise<Resolved> {
  const ranked = rank(def, tier);
  const ideal = ranked[0] ?? null;
  let mock = false;
  for (const c of ranked.slice(0, CANDIDATES)) {
    const route = await selectRoute(userId, c.model, c.kind).catch(() => null);
    if (!route) continue;
    if (route.adapter.info.id === "mock") {
      mock = true;
      continue;
    }
    return { real: { ...c, provider: route.adapter.info.id, byok: route.billing === "byok" }, ideal, mock: true };
  }
  return { real: null, ideal, mock };
}

function chosenFormatNeeds(spec: FormatSpec | null): { speech: boolean; dialogueOnScreen: boolean } {
  if (!spec) return { speech: true, dialogueOnScreen: true };
  return { speech: spec.narration.enabled || spec.dialogue.density !== "none", dialogueOnScreen: spec.dialogue.density !== "none" };
}

function step(s: ReadinessStepDTO): ReadinessStepDTO {
  return s;
}

export async function computeReadiness(userId: string, q: ReadinessQuery): Promise<ReadinessDTO> {
  const tier = q.qualityTier ?? "standard";
  let spec: FormatSpec | null = null;
  if (q.formatId) {
    const f = await resolveFormat(q.formatId, userId);
    if (!f) throw notFound("Format");
    spec = f.spec;
  }
  const minutes = Math.min(180, Math.max(0.25, q.minutes ?? (q.mode === "film" ? 5 : spec ? spec.length.typicalSec / 60 : 1)));
  const needs = chosenFormatNeeds(spec);
  const speaks = q.dialogue !== false;
  const required: Record<ReadinessStepKey, boolean> = {
    story: true,
    images: true,
    video: true,
    dialogue: needs.dialogueOnScreen && speaks,
    voices: needs.speech && speaks,
    music: q.music !== false,
    sfx: q.mode !== "short" || !spec,
    lipsync: needs.dialogueOnScreen && speaks,
    edit: true,
    render: true,
  };
  /** Steps switched off for this production (rather than unneeded by the format). */
  const switchedOff = (key: ReadinessStepKey) => (key === "music" && q.music === false) || ((key === "dialogue" || key === "voices" || key === "lipsync") && !speaks);

  const resolved = new Map<ReadinessStepKey, Resolved>();
  for (const def of MODEL_STEPS) resolved.set(def.key, await resolveStep(userId, def, tier));

  const out: ReadinessStepDTO[] = [];

  // Story: Claude plans, writes, QA-checks and edit-reviews; deterministic templates without it.
  const claude = llmAvailable();
  out.push(
    step({
      key: "story",
      label: "Story, script & direction (Claude)",
      status: claude ? "ready" : "offline",
      required: required.story,
      model: { id: env.DIRECTOR_MODEL, name: "Claude", provider: "anthropic" },
      why: claude
        ? "Claude writes the story bible, shot lists, QA verdicts and edit notes."
        : "No Claude key: a deterministic template planner writes formulaic stories. Add ANTHROPIC_API_KEY for real writing, QA and self-editing.",
      fixHref: claude ? null : PROVIDERS_HREF,
      requiredKeys: claude ? [] : ["ANTHROPIC_API_KEY"],
    }),
  );

  for (const def of MODEL_STEPS) {
    const r = resolved.get(def.key)!;
    let status: ReadinessStepDTO["status"] = r.real ? "ready" : r.mock ? "offline" : "missing";
    let model: ReadinessStepDTO["model"] = null;
    let why = "";
    let fixHref: string | null = null;
    let requiredKeys: string[] = [];

    if (def.key === "dialogue" && !r.real) {
      // Speech can also be produced by TTS + a lip-sync pass.
      const tts = resolved.get("voices")!;
      const lip = resolved.get("lipsync")!;
      if (tts.real && lip.real) {
        status = "ready";
        model = { id: lip.real.model.id, name: lip.real.model.name, provider: lip.real.provider };
        why = `No native-dialogue video model configured; ${tts.real.model.name} voices + ${lip.real.model.name} lip-sync cover on-screen speech.`;
      }
    }
    if (!model && r.real) {
      model = { id: r.real.model.id, name: r.real.model.name, provider: r.real.provider };
      why = `${r.real.model.name} via ${r.real.provider}${r.real.byok ? " (your key, no credits)" : ""}.`;
      if (r.ideal && r.ideal.model.id !== r.real.model.id && r.ideal.model.quality > r.real.model.quality) {
        const up = keysFor(r.ideal.model, r.ideal.kind);
        if (up.keys.length) why += ` A higher-quality option, ${r.ideal.model.name}, needs ${up.keys.join(" + ")}.`;
      }
    }
    if (!model) {
      if (r.ideal) {
        const k = keysFor(r.ideal.model, r.ideal.kind);
        model = { id: r.ideal.model.id, name: r.ideal.model.name, provider: firstProvider(r.ideal.model, r.ideal.kind) };
        requiredKeys = k.keys;
        fixHref = k.href;
        why =
          status === "offline"
            ? `Runs on the offline mock (placeholder media). Add ${k.keys.join(" or ") || "a provider key"} or connect an MCP server to use ${r.ideal.model.name} for real results.`
            : `Nothing can run this step: no provider is configured and offline mock mode is off (MOCK_MODE=never). Add ${k.keys.join(" or ") || "a provider key"}.`;
      } else {
        why = "No model in the catalog supports this step.";
        fixHref = PROVIDERS_HREF;
      }
    }
    if (!required[def.key] && status !== "ready") why = `${switchedOff(def.key) ? "Turned off for this production" : `Not needed for this ${spec ? "format" : "mode"}`}. ${why}`;
    out.push(step({ key: def.key, label: def.label, status, required: required[def.key], model, why, fixHref, requiredKeys }));
  }

  // Order as the pipeline runs.
  const order: ReadinessStepKey[] = ["story", "images", "video", "dialogue", "voices", "music", "sfx", "lipsync", "edit", "render"];
  out.push(
    step({ key: "edit", label: "Auto-edit & timeline", status: "ready", required: true, model: { id: "ffmpeg", name: "FFmpeg auto-editor", provider: "local" }, why: "Cuts, transitions, ducking, captions and review passes run locally on FFmpeg.", fixHref: null, requiredKeys: [] }),
    step({ key: "render", label: "Final render & live channel", status: "ready", required: true, model: { id: "ffmpeg", name: "FFmpeg renderer", provider: "local" }, why: "H.264/AAC render and HLS channel are produced by the worker (FFmpeg).", fixHref: null, requiredKeys: [] }),
  );
  out.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));

  // ---- estimate ----------------------------------------------------------
  const shotSec = spec?.visual.shotLengthAvgSec ?? 5;
  const shots = Math.max(1, Math.ceil((minutes * 60) / Math.max(1.5, shotSec)));
  const price = (key: ReadinessStepKey, params: Parameters<typeof estimateCredits>[2]): number => {
    const r = resolved.get(key);
    const pick = r?.real ?? r?.ideal;
    return pick ? estimateCredits(pick.model, pick.kind, params) : 0;
  };
  let credits = 0;
  credits += price("video", { durationSec: Math.min(12, Math.max(2, shotSec)) }) * shots;
  credits += price("images", { numOutputs: 1 }) * (shots + 6);
  if (required.voices) credits += price("voices", { text: "x".repeat(90) }) * shots;
  if (required.music) credits += price("music", { durationSec: 30 }) * Math.max(1, Math.round(minutes * 2));
  if (required.sfx) credits += price("sfx", { durationSec: Math.ceil(shotSec) }) * shots;
  if (required.lipsync) credits += price("lipsync", { durationSec: Math.ceil(shotSec) }) * Math.ceil(shots * 0.25);
  credits = Math.round(credits * 1.25); // QA retries and re-edits
  const videoSpeed = (resolved.get("video")?.real ?? resolved.get("video")?.ideal)?.model.speed ?? 3;
  const wallMin = (shots * (300 / Math.max(1, videoSpeed))) / 4 / 60 + minutes + 2;

  const summary = { ready: 0, offline: 0, missing: 0 };
  for (const s of out) summary[s.status]++;
  return {
    mode: q.mode,
    minutes: Math.round(minutes * 100) / 100,
    formatId: q.formatId ?? null,
    steps: out,
    estimate: { credits, usdApprox: Math.round(credits) / 100, minutes: Math.round(wallMin * 10) / 10 },
    offlinePossible: true,
    summary,
  };
}
