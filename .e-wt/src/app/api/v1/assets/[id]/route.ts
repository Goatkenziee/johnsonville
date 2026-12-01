import { json, notFound, route } from "@/server/http";
import { deleteAsset, getAsset, toAssetDTO } from "@/server/assets";
import type { AssetDTO } from "@/lib/api/types";

type Params = { id: string };

/** GET /api/v1/assets/:id — own or public asset. */
export const GET = route<Params>(async (_req, { params, principal }) => {
  const asset = await getAsset(params.id);
  if (!asset || (asset.userId !== principal.user.id && !asset.isPublic)) throw notFound("Asset");
  const dto: AssetDTO = await toAssetDTO(asset);
  return json(dto, { headers: { "cache-control": "no-store" } });
});

/** DELETE /api/v1/assets/:id — soft-delete + remove the stored files. */
export const DELETE = route<Params>(async (_req, { params, principal }) => {
  const asset = await getAsset(params.id);
  if (!asset || asset.userId !== principal.user.id) throw notFound("Asset");
  await deleteAsset(asset.id, principal.user.id);
  return json({ ok: true });
});
