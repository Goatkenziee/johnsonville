import { json, publicRoute } from "@/server/http";
import { previewUrls } from "@/server/previews";
import { STYLES, type StyleDTO } from "@/lib/director/styles";

/** GET /api/v1/styles (public) — visual styles for productions, with rendered previews when available. */
export const GET = publicRoute(async () => {
  const urls = await previewUrls(STYLES.map((s) => `style:${s.id}`));
  const styles: StyleDTO[] = STYLES.map((s) => {
    const dto: StyleDTO & { keywords?: string[] } = { ...s, previewUrl: urls.get(`style:${s.id}`) ?? null };
    delete dto.keywords;
    return dto;
  });
  return json({ styles }, { headers: { "cache-control": "public, max-age=60" } });
});
