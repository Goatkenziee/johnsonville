import "server-only";
import type { ProductionSettings } from "@/lib/director/schema";
import type { FormatSpec } from "@/lib/director/format";

/**
 * Make production settings follow the format: voice (narration / dialogue) on or off,
 * burned-in captions per the editing spec. The format wins for these flags
 * (they define the show); everything else (models, QA, concurrency, language) stays as the
 * user set it and can still be edited on the production afterwards.
 */
export function applyFormatToSettings(settings: ProductionSettings, spec: FormatSpec): ProductionSettings {
  const spoken = spec.narration.enabled || spec.dialogue.density !== "none";
  const captions = spec.editing.captions.enabled;
  return {
    ...settings,
    audio: {
      ...settings.audio,
      dialogue: spoken,
      subtitles: captions || settings.audio.subtitles,
    },
    render: { ...settings.render, burnSubtitles: captions },
  };
}
