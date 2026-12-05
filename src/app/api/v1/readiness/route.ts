import { z } from "zod";
import { json, parseQuery, route } from "@/server/http";
import { computeReadiness } from "@/server/formats/readiness";
import type { ReadinessDTO } from "@/lib/api/types";

/** "true" / "false" query flags (omitted = on). */
const flag = z
  .enum(["true", "false"])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === "true"));

const querySchema = z.object({
  mode: z.enum(["film", "series", "short"]).default("film"),
  minutes: z.coerce.number().min(0.25).max(180).optional(),
  formatId: z.string().max(100).optional(),
  qualityTier: z.enum(["draft", "standard", "premium"]).optional(),
  music: flag,
  dialogue: flag,
});

/**
 * GET /api/v1/readiness?mode=film|series|short&minutes=N&formatId=&music=false&dialogue=false — per-step model choice,
 * what is ready / offline / missing, the keys or integrations that fix it, and a cost / time estimate.
 */
export const GET = route(async (req, { principal }) => {
  const q = parseQuery(req, querySchema);
  const dto: ReadinessDTO = await computeReadiness(principal.user.id, q);
  return json(dto, { headers: { "cache-control": "no-store" } });
});
