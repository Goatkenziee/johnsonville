import "server-only";
/**
 * CONTRACT (owner: WP5 editor-render-stream). Timeline rendering + the live channel.
 *
 * Implementation map:
 *   graph.ts      pure planning + FFmpeg filter-graph builders (unit-tested)
 *   subtitles.ts  cue extraction, ASS / WebVTT / SRT writers
 *   render.ts     the staged renderer (mezzanines -> chunks -> audio master -> mux)
 *   timelines.ts  timeline CRUD (optimistic concurrency), renders, DTOs
 *   hls.ts        EVENT playlist model; stream.ts publishes episodes to it
 */
import type { RenderSettings, Timeline } from "@/lib/timeline/schema";
import type { RenderRow, TimelineRow } from "@/server/db/schema";
import { renderTimelineInternal, type RenderOutput } from "./render";
import * as streams from "./stream";
import * as tl from "./timelines";

export type { RenderOutput } from "./render";
export { RenderInputError, canUseAsset } from "./access";
export {
  RENDER_JOB,
  getRenderById,
  getRenderForUser,
  getTimelineById,
  getTimelineForUser,
  listRenders,
  listTimelines,
  publishRender,
  toRenderDTO,
  toRenderDTOs,
  toTimelineDTO,
  toTimelineDTOs,
  type RenderJobPayload,
} from "./timelines";
export { deleteStream, getStreamState, streamPlaylistPath, type StreamState } from "./stream";
export { BUILTIN_LOOKS } from "./resources";

/**
 * Render synchronously (call from inside a job). Creates the output asset(s): the video
 * (source "render") and, when the timeline has subtitle clips and `sidecarSubtitles` is
 * set, WebVTT + SRT assets (`subtitleAssetId` is the VTT; the SRT id is in both assets'
 * metadata). `renderId` / `timelineId` are optional bookkeeping stored in asset metadata.
 */
export async function renderTimeline(args: {
  userId: string;
  timeline: Timeline;
  settings: RenderSettings;
  productionId?: string;
  episodeId?: string;
  title?: string;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  renderId?: string;
  timelineId?: string;
}): Promise<RenderOutput> {
  return renderTimelineInternal(args);
}

/**
 * Create a renders row + enqueue `render.timeline` (with a snapshot of the timeline).
 * `opts.parentJobId` runs it as a child job (the parent is woken when it finishes).
 */
export async function enqueueRender(
  userId: string,
  timelineId: string,
  settings: Partial<RenderSettings>,
  opts?: { parentJobId?: string; priority?: number },
): Promise<RenderRow> {
  return tl.enqueueRender(userId, timelineId, settings, opts);
}

export async function createTimeline(
  userId: string,
  data: Timeline,
  opts?: { name?: string; productionId?: string; episodeId?: string },
): Promise<TimelineRow> {
  return tl.createTimeline(userId, data, opts);
}

/** Replace a timeline's data; HttpError 409 when `expectedVersion` is stale. */
export async function updateTimeline(
  id: string,
  userId: string,
  data: Timeline,
  expectedVersion?: number,
  opts?: { name?: string },
): Promise<TimelineRow> {
  return tl.updateTimeline(id, userId, data, expectedVersion, opts);
}

/**
 * Append a rendered episode to the production's never-ending HLS EVENT playlist
 * (streams/<productionId>/index.m3u8), with #EXT-X-DISCONTINUITY between episodes.
 * Idempotent per (episodeId, videoAssetId); HttpError 409 `stream_ended` after endStream.
 */
export async function publishToStream(args: {
  productionId: string;
  episodeId: string;
  videoAssetId: string;
  title?: string;
  signal?: AbortSignal;
}): Promise<{ firstSegment: number; segmentCount: number }> {
  return streams.publishToStream(args);
}

/** Mark the playlist finished (#EXT-X-ENDLIST) when a production completes or stops. */
export async function endStream(productionId: string): Promise<void> {
  return streams.endStream(productionId);
}
