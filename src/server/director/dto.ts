import "server-only";
/** DTO mapping for productions (src/lib/api/types.ts). */
import type {
  CastMemberDTO,
  EpisodeDTO,
  ProductionMessageDTO,
  ProductionStateDTO,
  ProductionSummaryDTO,
  ShotDTO,
} from "@/lib/api/types";
import type { AssetDTO } from "@/lib/types/generation";
import type { EpisodeRow, ProductionRow, ShotRow, productionMessages } from "@/server/db/schema";
import { getAssets, toAssetDTOs } from "@/server/assets";
import { streamPlaylistPath } from "@/server/editor";
import { listEpisodes, listMessages, listProductionShots } from "./store";

type MessageRow = typeof productionMessages.$inferSelect;

async function assetMap(ids: Array<string | null | undefined>): Promise<Map<string, AssetDTO>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return new Map();
  const rows = (await getAssets(unique)).filter((a) => !a.deletedAt);
  const dtos = await toAssetDTOs(rows);
  return new Map(dtos.map((d) => [d.id, d]));
}

function summary(p: ProductionRow, eps: EpisodeRow[], assets: Map<string, AssetDTO>): ProductionSummaryDTO {
  return {
    id: p.id,
    title: p.title,
    logline: p.logline,
    prompt: p.prompt,
    format: p.format,
    mode: p.mode,
    status: p.status,
    statusMessage: p.statusMessage,
    aspectRatio: p.aspectRatio,
    qualityTier: p.qualityTier,
    currentEpisode: p.currentEpisode,
    episodeCount: eps.length,
    publishedEpisodes: eps.filter((e) => e.publishedAt).length,
    spentCredits: p.spentCredits,
    budgetCredits: p.budgetCredits,
    cover: (p.coverAssetId && assets.get(p.coverAssetId)) || null,
    isPublic: p.isPublic,
    publicSlug: p.publicSlug,
    streamStatus: p.streamStatus,
    pendingApproval: p.pendingApproval,
    formatId: p.formatId,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export async function toProductionSummaries(rows: ProductionRow[]): Promise<ProductionSummaryDTO[]> {
  const eps = await Promise.all(rows.map((r) => listEpisodes(r.id)));
  const assets = await assetMap(rows.map((r) => r.coverAssetId));
  return rows.map((r, i) => summary(r, eps[i]!, assets));
}

export function toMessageDTO(m: MessageRow): ProductionMessageDTO {
  return { id: m.id, role: m.role, kind: m.kind, content: m.content, data: m.data ?? null, createdAt: m.createdAt.toISOString() };
}

function toShotDTO(s: ShotRow, assets: Map<string, AssetDTO>): ShotDTO {
  const get = (id: string | null) => (id && assets.get(id)) || null;
  return {
    id: s.id,
    episodeId: s.episodeId,
    index: s.index,
    sceneIndex: s.sceneIndex,
    status: s.status,
    spec: s.spec,
    modelId: s.modelId,
    keyframe: get(s.keyframeAssetId),
    clip: get(s.clipAssetId),
    final: get(s.finalAssetId),
    qa: s.qa,
    attempts: s.attempts,
    durationMs: s.durationMs,
    error: s.error,
    updatedAt: s.updatedAt.toISOString(),
  };
}

function toEpisodeDTO(e: EpisodeRow, assets: Map<string, AssetDTO>): EpisodeDTO {
  const get = (id: string | null) => (id && assets.get(id)) || null;
  return {
    id: e.id,
    index: e.index,
    title: e.title,
    synopsis: e.synopsis,
    status: e.status,
    script: e.script,
    timelineId: e.timelineId,
    render: get(e.renderAssetId),
    poster: get(e.posterAssetId),
    subtitles: get(e.subtitlesAssetId),
    durationMs: e.durationMs,
    reviews: e.reviews,
    publishedAt: e.publishedAt?.toISOString() ?? null,
    error: e.error,
  };
}

/** Full studio state. Shots are included for the most recent `shotEpisodes` episodes. */
export async function toProductionState(p: ProductionRow, isOwner: boolean, opts: { shotEpisodes?: number; messages?: number } = {}): Promise<ProductionStateDTO> {
  const eps = await listEpisodes(p.id);
  const recent = eps.slice(-(opts.shotEpisodes ?? 3));
  const shots = await listProductionShots(p.id, recent.map((e) => e.id));
  const messages = isOwner ? await listMessages(p.id, opts.messages ?? 200) : (await listMessages(p.id, opts.messages ?? 200)).filter((m) => m.role === "director" && m.kind === "milestone");
  const bible = p.bible;
  const assets = await assetMap([
    p.coverAssetId,
    ...Object.values(p.castMap).map((c) => c.sheetAssetId),
    ...Object.values(p.locationMap),
    ...eps.flatMap((e) => [e.renderAssetId, e.posterAssetId, e.subtitlesAssetId]),
    ...shots.flatMap((s) => [s.keyframeAssetId, s.clipAssetId, s.finalAssetId]),
  ]);
  const cast: CastMemberDTO[] = (bible?.characters ?? []).map((c) => {
    const m = p.castMap[c.key] ?? {};
    return {
      key: c.key,
      name: c.name,
      role: c.role,
      appearance: c.appearance,
      sheet: (m.sheetAssetId && assets.get(m.sheetAssetId)) || null,
      voiceId: m.voiceId ?? null,
      characterId: m.characterId ?? null,
    };
  });
  const locations = (bible?.locations ?? []).map((l) => ({ key: l.key, name: l.name, description: l.description, plate: (p.locationMap[l.key] && assets.get(p.locationMap[l.key]!)) || null }));
  const hasStream = eps.some((e) => e.hlsSegmentCount && e.hlsSegmentCount > 0);
  return {
    production: {
      ...summary(p, eps, assets),
      settings: p.settings,
      style: p.style,
      targetEpisodeSeconds: p.targetEpisodeSeconds,
      maxEpisodes: p.maxEpisodes,
      autoApprove: p.autoApprove,
      lastError: isOwner ? p.lastError : null,
    },
    bible,
    memory: p.memory,
    cast,
    locations,
    episodes: eps.map((e) => toEpisodeDTO(e, assets)),
    shots: shots.map((s) => toShotDTO(s, assets)),
    messages: messages.map(toMessageDTO),
    stream: { playlistUrl: hasStream ? streamPlaylistPath(p.id) : null, live: p.streamStatus === "live" },
    isOwner,
  };
}
