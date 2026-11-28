import "server-only";
/**
 * CONTRACT (owner: WP5 editor-render-stream). Timeline rendering + the live channel.
 */
import type { RenderSettings, Timeline } from "@/lib/timeline/schema";
import type { RenderRow, TimelineRow } from "@/server/db/schema";
import { notImplemented } from "@/server/notimpl";

export interface RenderOutput {
  outputAssetId: string;
  subtitleAssetId: string | null;
  durationMs: number;
}

/** Render synchronously (call from inside a job). Creates the output asset(s). */
export async function renderTimeline(_args: {
  userId: string;
  timeline: Timeline;
  settings: RenderSettings;
  productionId?: string;
  episodeId?: string;
  title?: string;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}): Promise<RenderOutput> {
  return notImplemented("renderTimeline");
}
/** Create a renders row + enqueue `render.timeline`. */
export async function enqueueRender(_userId: string, _timelineId: string, _settings: Partial<RenderSettings>): Promise<RenderRow> {
  return notImplemented("enqueueRender");
}
export async function createTimeline(_userId: string, _data: Timeline, _opts?: { name?: string; productionId?: string; episodeId?: string }): Promise<TimelineRow> {
  return notImplemented("createTimeline");
}
export async function updateTimeline(_id: string, _userId: string, _data: Timeline, _expectedVersion?: number): Promise<TimelineRow> {
  return notImplemented("updateTimeline");
}
/**
 * Append a rendered episode to the production's never-ending HLS EVENT playlist
 * (streams/<productionId>/index.m3u8), with #EXT-X-DISCONTINUITY between episodes.
 */
export async function publishToStream(_args: { productionId: string; episodeId: string; videoAssetId: string; title?: string }): Promise<{ firstSegment: number; segmentCount: number }> {
  return notImplemented("publishToStream");
}
/** Mark the playlist finished (#EXT-X-ENDLIST) when a production completes or stops. */
export async function endStream(_productionId: string): Promise<void> {
  return notImplemented("endStream");
}
