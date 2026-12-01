import "server-only";
import type { GenerationRow } from "@/server/db/schema";
import { getAssets, toAssetDTOs } from "@/server/assets";
import { getModel } from "@/lib/models";
import type { AssetDTO, GenerationDTO } from "@/lib/types/generation";

/** Map rows to DTOs, loading every referenced output asset in one query. */
export async function toGenerationDTOs(rows: GenerationRow[]): Promise<GenerationDTO[]> {
  const ids = [...new Set(rows.flatMap((r) => r.outputAssetIds))];
  const assets = await getAssets(ids);
  const dtos = await toAssetDTOs(assets);
  const byId = new Map<string, AssetDTO>(dtos.map((d) => [d.id, d]));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    modelId: r.modelId,
    modelName: getModel(r.modelId)?.name ?? r.modelId,
    provider: r.provider,
    status: r.status,
    progress: r.progress,
    prompt: r.prompt,
    params: r.params,
    inputs: r.inputs,
    outputs: r.outputAssetIds.map((id) => byId.get(id)).filter((a): a is AssetDTO => !!a),
    error: r.error,
    costCredits: r.costCredits,
    billing: r.billing,
    isPublic: r.isPublic,
    likesCount: r.likesCount,
    parentId: r.parentId,
    appSlug: r.appSlug,
    createdAt: r.createdAt.toISOString(),
    completedAt: r.completedAt ? r.completedAt.toISOString() : null,
  }));
}

export async function toGenerationDTO(row: GenerationRow): Promise<GenerationDTO> {
  const [dto] = await toGenerationDTOs([row]);
  return dto!;
}
