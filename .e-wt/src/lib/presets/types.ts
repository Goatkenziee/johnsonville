/**
 * Preset shapes (isomorphic). Presets are data: pickers show them, the Director planner
 * references camera ids in shot specs and `expandPrompt` appends their fragments.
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
  /**
   * Provider-native parameters keyed by model family / parameter dialect, e.g.
   * `{ ltx: { camera_motion: "dolly_in" }, higgsfield: { camera_movement: "dolly-in" } }`.
   * Families used: `ltx` (LTX 2.5 camera_motion), `minimax` (H3 Max camera-controls
   * free_camera_preset), `higgsfield` (Cinema Studio 4.0 camera_movement), `kling`
   * (Kling direct API camera_control), `timeline` (editor transition type + duration).
   */
  native?: Record<string, Record<string, unknown>>;
  /** Models this preset works best with (ids); empty = all video models. */
  recommendedModels?: string[];
  /** Static preview media under /public/presets or a storage key rendered by the preset job. */
  previewUrl?: string;
  tags?: string[];
}
