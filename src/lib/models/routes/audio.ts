/**
 * Provider catalog — owner: WP2 (ElevenLabs direct API; fal audio routes live in catalog.ts).
 * Endpoints are ElevenLabs model ids; mappers live in src/server/providers/elevenlabs.
 */
import type { TaskKind } from "@/lib/types/generation";
import type { ModelDef, ModelRoute } from "../types";
import type { ProviderCatalog } from "./index";

const el = (endpoint: string, kinds: TaskKind[], mapper: string): ModelRoute => ({ provider: "elevenlabs", endpoint, kinds, mapper });

/** ElevenLabs-only models (not on fal). */
const MODELS: ModelDef[] = [
  {
    id: "elevenlabs-tts-flash",
    name: "ElevenLabs Flash v2.5",
    vendor: "ElevenLabs",
    family: "elevenlabs",
    modality: "audio",
    kinds: ["text-to-speech"],
    description: "Ultra-low-latency speech for drafts and live previews, with word timestamps.",
    tags: ["fast"],
    capabilities: { supportsSeed: true },
    pricing: { unit: "1k_chars", credits: 6.5 },
    routes: [el("eleven_flash_v2_5", ["text-to-speech"], "el-tts")],
    quality: 4,
    speed: 5,
    strengths: ["dialogue"],
  },
];

const ROUTES: Record<string, ModelRoute[]> = {
  "elevenlabs-tts": [el("eleven_v4", ["text-to-speech"], "el-tts")],
  "elevenlabs-sfx": [el("eleven_text_to_sound_v3", ["sound-effect"], "el-sfx")],
  "elevenlabs-music": [el("music_v2_5", ["music"], "el-music")],
  "elevenlabs-scribe": [el("scribe_v2", ["speech-to-text"], "el-stt")],
};

export const AUDIO_CATALOG: ProviderCatalog = { models: MODELS, routes: ROUTES };
