/**
 * Creative presets (owner: WP2 catalog-providers). Isomorphic data used by pickers,
 * the Director planner (camera motion ids in shot specs) and prompt expansion.
 */
export type PresetKind = "camera" | "effect" | "style" | "transition";

export interface Preset {
  id: string;
  kind: PresetKind;
  name: string;
  category: string;
  description: string;
  /** Text appended to the prompt for models with prompt-level control. */
  promptFragment: string;
  /** Provider-native parameters keyed by model family, e.g. { kling: { camera_control: ... } }. */
  native?: Record<string, Record<string, unknown>>;
  /** Models this preset works best with (ids); empty = all video models. */
  recommendedModels?: string[];
  /** Static preview media under /public/presets or a storage key rendered by the preset job. */
  previewUrl?: string;
  tags?: string[];
}

export const CAMERA_MOTIONS: Preset[] = [
  { id: "static", kind: "camera", name: "Locked off", category: "Basic", description: "Tripod shot, no camera movement.", promptFragment: "static locked-off camera, no camera movement" },
  { id: "dolly_in", kind: "camera", name: "Dolly in", category: "Push & pull", description: "Camera glides steadily toward the subject.", promptFragment: "slow smooth dolly-in toward the subject" },
];
export const EFFECTS: Preset[] = [];
export const IMAGE_STYLES: Preset[] = [];
export const TRANSITION_PRESETS: Preset[] = [];

export function getPreset(id: string | undefined | null): Preset | undefined {
  if (!id) return undefined;
  return [...CAMERA_MOTIONS, ...EFFECTS, ...IMAGE_STYLES, ...TRANSITION_PRESETS].find((p) => p.id === id);
}

/** Expand a prompt with the selected camera motion / effect / style fragments. */
export function expandPrompt(prompt: string, ids: { cameraMotionId?: string; effectId?: string; styleId?: string }): string {
  const parts = [prompt.trim()];
  for (const id of [ids.styleId, ids.effectId, ids.cameraMotionId]) {
    const p = getPreset(id);
    if (p?.promptFragment) parts.push(p.promptFragment);
  }
  return parts.filter(Boolean).join(". ");
}
