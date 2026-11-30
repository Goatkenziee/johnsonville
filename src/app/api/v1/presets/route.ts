import { z } from "zod";
import { json, parseQuery, publicRoute } from "@/server/http";
import { previewUrls } from "@/server/previews";
import { CAMERA_MOTIONS, EFFECTS, IMAGE_STYLES, TRANSITION_PRESETS, type Preset, type PresetKind } from "@/lib/presets";
import { TASK_KINDS, TASK_MODALITY, type TaskKind } from "@/lib/types/generation";

/** App / template shape (src/lib/presets/apps.ts, ARCHITECTURE §4). */
interface AppTemplate {
  slug: string;
  name: string;
  description: string;
  category: string;
  kind: TaskKind;
  modelId: string;
  inputs: Array<{ role: string; label: string; required: boolean }>;
  params: Record<string, unknown>;
  promptTemplate: string;
}

/** The app catalog module is not part of this build yet; no templates are offered. */
const APPS: AppTemplate[] = [];

const PRESET_KINDS = ["camera", "effect", "style", "transition"] as const satisfies readonly PresetKind[];

const querySchema = z.object({
  kind: z.union([z.enum(PRESET_KINDS), z.enum(TASK_KINDS)]).optional(),
});

function presetsFor(kinds: readonly PresetKind[]): Preset[] {
  const all: Record<PresetKind, Preset[]> = { camera: CAMERA_MOTIONS, effect: EFFECTS, style: IMAGE_STYLES, transition: TRANSITION_PRESETS };
  return kinds.flatMap((k) => all[k]);
}

/**
 * GET /api/v1/presets?kind= — creative presets and app templates.
 * `kind` may be a preset kind (camera | effect | style | transition) or a task kind, which
 * returns the presets relevant to that task's modality and the apps for that task.
 */
export const GET = publicRoute(async (req) => {
  const { kind } = parseQuery(req, querySchema);
  let presets: Preset[];
  let apps: AppTemplate[] = APPS;
  if (!kind) {
    presets = presetsFor(PRESET_KINDS);
  } else if ((PRESET_KINDS as readonly string[]).includes(kind)) {
    presets = presetsFor([kind as PresetKind]);
  } else {
    const task = kind as TaskKind;
    const modality = TASK_MODALITY[task];
    presets = presetsFor(modality === "video" ? ["camera", "effect", "transition"] : modality === "image" ? ["style", "effect"] : []);
    apps = APPS.filter((a) => a.kind === task);
  }
  // Rendered previews (admin → Previews / `pnpm previews`) override the static ones.
  const urls = await previewUrls(presets.map((p) => `preset:${p.id}`));
  presets = presets.map((p) => (urls.has(`preset:${p.id}`) ? { ...p, previewUrl: urls.get(`preset:${p.id}`) } : p));
  return json({ presets, apps }, { headers: { "cache-control": "public, max-age=300" } });
});
