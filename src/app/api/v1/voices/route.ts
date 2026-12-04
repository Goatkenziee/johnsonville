import { json, route } from "@/server/http";
import { resolveCredentials } from "@/server/providers/registry";
import { MOCK_VOICES, listVoices } from "@/server/providers/elevenlabs/voices";
import type { VoiceDTO, VoicesDTO } from "@/lib/api/types";

/**
 * GET /api/v1/voices: voices the caller can pick for voiceovers, lip sync scripts and
 * characters. Uses the caller's own ElevenLabs key, else the platform key; with neither
 * (or offline) it returns the standard ElevenLabs voice set, whose ids work on any account.
 */
export const GET = route(async (_req, { principal }) => {
  const creds = await resolveCredentials(principal.user.id, "elevenlabs").catch(() => null);
  const list = await listVoices(creds?.credentials ?? null);
  const body: VoicesDTO = {
    voices: list.map(
      (v): VoiceDTO => ({
        id: v.id,
        name: v.name,
        description: v.description,
        gender: v.gender ?? null,
        age: v.age ?? null,
        accent: v.accent ?? null,
        useCase: v.useCase ?? null,
        previewUrl: v.previewUrl ?? null,
      }),
    ),
    source: list === MOCK_VOICES ? "default" : "account",
  };
  return json(body, { headers: { "cache-control": "private, max-age=300" } });
});
