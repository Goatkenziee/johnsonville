import { HttpError, badRequest, json, route } from "@/server/http";
import { toAssetDTO } from "@/server/assets";
import { createUploadAsset, maxUploadBytes } from "@/server/assets/upload";
import type { AssetDTO } from "@/lib/api/types";

/** POST /api/v1/uploads — multipart `file` (+ optional `projectId`, `title`) -> 201 AssetDTO. */
export const POST = route(async (req, { principal }) => {
  // Reject oversize bodies before buffering them (multipart overhead allowance: 1 MB).
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared && declared > maxUploadBytes() + 1024 * 1024) {
    throw new HttpError(413, `File too large (max ${Math.round(maxUploadBytes() / 1024 / 1024)} MB)`, "file_too_large");
  }
  if (!(req.headers.get("content-type") ?? "").toLowerCase().includes("multipart/form-data")) {
    throw badRequest("Send multipart/form-data with a `file` field");
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw badRequest("Malformed multipart body");
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Missing `file` field");
  const projectId = form.get("projectId");
  const title = form.get("title");
  const asset = await createUploadAsset(principal.user.id, file, {
    projectId: typeof projectId === "string" && projectId.trim() ? projectId.trim() : null,
    title: typeof title === "string" ? title : null,
  });
  const dto: AssetDTO = await toAssetDTO(asset);
  return json(dto, { status: 201 });
});
