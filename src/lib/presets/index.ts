/**
 * Creative presets (owner: WP2 catalog-providers). Isomorphic data used by pickers,
 * the Director planner (camera motion ids in shot specs) and prompt expansion.
 */
import { CAMERA_MOTIONS } from "./camera";
import { EFFECTS } from "./effects";
import { IMAGE_STYLES } from "./styles";
import { TRANSITION_PRESETS } from "./transitions";
import type { Preset, PresetKind } from "./types";

export type { Preset, PresetKind } from "./types";
export { CAMERA_MOTIONS } from "./camera";
export { EFFECTS } from "./effects";
export { IMAGE_STYLES } from "./styles";
export { TRANSITION_PRESETS } from "./transitions";
export { APPS, getApp, renderAppPrompt, type AppTemplate, type AppInput, type AppField } from "./apps";

export const ALL_PRESETS: Preset[] = [...CAMERA_MOTIONS, ...EFFECTS, ...IMAGE_STYLES, ...TRANSITION_PRESETS];

const BY_ID = new Map<string, Preset>(ALL_PRESETS.map((p) => [p.id, p]));

export function getPreset(id: string | undefined | null): Preset | undefined {
  if (!id) return undefined;
  return BY_ID.get(id);
}

export function presetsByKind(kind: PresetKind): Preset[] {
  return ALL_PRESETS.filter((p) => p.kind === kind);
}

/**
 * Provider-native parameters of a preset for one family (e.g. "ltx", "higgsfield", "kling").
 * Returns undefined when the preset has none for that family.
 */
export function nativePresetParams(id: string | undefined | null, family: string): Record<string, unknown> | undefined {
  return getPreset(id)?.native?.[family];
}

/** Expand a prompt with the selected camera motion / effect / style fragments. */
export function expandPrompt(prompt: string, ids: { cameraMotionId?: string; effectId?: string; styleId?: string }): string {
  const base = prompt.trim().replace(/[.\s]+$/, "");
  const parts = base ? [base] : [];
  const lower = base.toLowerCase();
  for (const id of [ids.styleId, ids.effectId, ids.cameraMotionId]) {
    const p = getPreset(id);
    // Skip fragments already present (re-expansion of an expanded prompt stays stable).
    if (p?.promptFragment && !lower.includes(p.promptFragment.toLowerCase())) parts.push(p.promptFragment);
  }
  return parts.join(". ");
}
