import "server-only";
/**
 * Model picker data: the catalog without routing internals plus, per viewer, whether a
 * route is usable and what would pay for it. Mirrors `selectRoute()` (BYOK > platform key
 * > offline mock per MOCK_MODE) but resolves each provider's credentials only once.
 */
import { env } from "@/server/env";
import { getProvider, resolveCredentials } from "@/server/providers/registry";
import { listModels, modelsForKind } from "@/lib/models";
import type { ModelDef } from "@/lib/models/types";
import type { ModelSummaryDTO } from "@/lib/api/types";
import type { BillingMode, Modality, ProviderId, TaskKind } from "@/lib/types/generation";

export async function listModelSummaries(userId: string | null, q: { kind?: TaskKind; modality?: Modality } = {}): Promise<ModelSummaryDTO[]> {
  let models: ModelDef[] = q.kind ? modelsForKind(q.kind) : listModels();
  if (q.modality) models = models.filter((m) => m.modality === q.modality);

  const configured = new Map<ProviderId, "byok" | "platform" | null>();
  for (const providerId of new Set(models.flatMap((m) => m.routes.map((r) => r.provider)))) {
    if (!getProvider(providerId)) {
      configured.set(providerId, null);
      continue;
    }
    const creds = await resolveCredentials(userId, providerId).catch(() => null);
    configured.set(providerId, creds?.billing ?? null);
  }
  const mock = !!getProvider("mock");

  return models.map((model) => {
    const kind = q.kind && model.kinds.includes(q.kind) ? q.kind : model.kinds[0];
    let billing: BillingMode | null = null;
    if (env.MOCK_MODE === "always" && mock) {
      billing = "mock";
    } else {
      for (const route of model.routes) {
        if (kind && route.kinds && !route.kinds.includes(kind)) continue;
        const b = configured.get(route.provider);
        if (b) {
          billing = b;
          break;
        }
      }
      if (!billing && env.MOCK_MODE === "auto" && mock) billing = "mock";
    }
    const { routes, ...rest } = model;
    return {
      ...rest,
      available: billing !== null,
      billing: billing ?? "platform",
      providers: [...new Set(routes.map((r) => r.provider))],
    };
  });
}
