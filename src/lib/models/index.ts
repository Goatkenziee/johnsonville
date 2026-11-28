/**
 * Model catalog access (isomorphic). Merges BASE_MODELS with provider route files.
 * Route priority inside a model = order in its `routes` array (base fal routes first,
 * then provider files in EXTRA_ORDER). The worker picks the first configured route.
 */
import type { GenerationParams, Resolution, TaskKind } from "@/lib/types/generation";
import { BASE_MODELS } from "./catalog";
import { PROVIDER_CATALOGS } from "./routes";
import type { ModelDef } from "./types";

export type { ModelDef, ModelRoute, ModelCapabilities, ModelPricing } from "./types";

let cache: Map<string, ModelDef> | null = null;

function build(): Map<string, ModelDef> {
  const map = new Map<string, ModelDef>();
  for (const m of BASE_MODELS) map.set(m.id, { ...m, routes: [...m.routes] });
  for (const cat of PROVIDER_CATALOGS) {
    for (const m of cat.models ?? []) {
      const existing = map.get(m.id);
      if (existing) existing.routes.push(...m.routes);
      else map.set(m.id, { ...m, routes: [...m.routes] });
    }
    for (const [id, routes] of Object.entries(cat.routes ?? {})) {
      const existing = map.get(id);
      if (existing) existing.routes.push(...routes);
    }
  }
  return map;
}

function models(): Map<string, ModelDef> {
  if (!cache) cache = build();
  return cache;
}

export function getModel(id: string): ModelDef | undefined {
  return models().get(id);
}

export function listModels(opts: { includeHidden?: boolean } = {}): ModelDef[] {
  return [...models().values()].filter((m) => opts.includeHidden || !m.hidden);
}

export function modelsForKind(kind: TaskKind, opts: { includeHidden?: boolean } = {}): ModelDef[] {
  return listModels(opts)
    .filter((m) => m.kinds.includes(kind))
    .sort((a, b) => b.quality - a.quality || b.speed - a.speed);
}

/** Credits for a request at platform pricing (before BYOK / mock discounts). */
export function estimateCredits(model: ModelDef, kind: TaskKind, params: GenerationParams): number {
  const p = model.pricing;
  const res = (params.resolution ?? model.defaults?.resolution) as Resolution | undefined;
  const unitCredits = (res && p.byResolution?.[res]) ?? p.credits;
  let units = 1;
  switch (p.unit) {
    case "image":
      units = params.numOutputs ?? model.defaults?.numOutputs ?? 1;
      break;
    case "second":
      units = Math.max(1, Math.ceil(params.durationSec ?? model.defaults?.durationSec ?? 5));
      break;
    case "minute":
      units = Math.max(1, Math.ceil((params.durationSec ?? 60) / 60));
      break;
    case "1k_chars":
      units = Math.max(1, Math.ceil((params.text ?? params.prompt ?? "").length / 1000));
      break;
    case "request":
      units = params.numOutputs ?? 1;
      break;
  }
  let total = unitCredits * units;
  if (params.audio && p.audioMultiplier) total *= p.audioMultiplier;
  void kind;
  return Math.max(p.minimum ?? 1, Math.round(total));
}
