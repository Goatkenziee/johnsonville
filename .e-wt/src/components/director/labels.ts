import type { EpisodeDTO, ProductionSummaryDTO, ShotDTO } from "@/lib/api/types";
import type { PrintState } from "@/components/media/print-frame";
import type { ProductionFormat, ProductionMode, ProductionStatus } from "@/lib/director/schema";

export const FORMAT_LABEL: Record<ProductionFormat, string> = {
  short_film: "Short film",
  series: "Series",
  music_video: "Music video",
  trailer: "Trailer",
  commercial: "Commercial",
  documentary: "Documentary",
  anime: "Anime",
  animation: "Animation",
  vlog: "Vlog",
  news: "News",
  explainer: "Explainer",
  ugc_ad: "UGC ad",
};

export const MODE_LABEL: Record<ProductionMode, string> = {
  one_shot: "One film",
  series: "Series",
  infinite: "Endless channel",
};

export type Tone = "live" | "run" | "wait" | "done" | "bad" | "idle";

export const STATUS_LABEL: Record<ProductionStatus, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "idle" },
  planning: { label: "Writing the treatment", tone: "run" },
  casting: { label: "Casting", tone: "run" },
  awaiting_approval: { label: "Waiting for you", tone: "wait" },
  producing: { label: "Shooting", tone: "run" },
  editing: { label: "Editing", tone: "run" },
  publishing: { label: "Publishing", tone: "run" },
  paused: { label: "Paused", tone: "idle" },
  completed: { label: "Finished", tone: "done" },
  stopped: { label: "Stopped", tone: "idle" },
  failed: { label: "Failed", tone: "bad" },
};

export const RUNNING: ReadonlySet<ProductionStatus> = new Set(["planning", "casting", "producing", "editing", "publishing"]);

export function isOnAir(p: Pick<ProductionSummaryDTO, "streamStatus">): boolean {
  return p.streamStatus === "live";
}

export const TONE_TEXT: Record<Tone, string> = {
  live: "text-tally",
  run: "text-accent",
  wait: "text-grade",
  done: "text-success",
  bad: "text-danger",
  idle: "text-muted",
};

export const TONE_DOT: Record<Tone, string> = {
  live: "bg-tally",
  run: "bg-accent",
  wait: "bg-grade",
  done: "bg-success",
  bad: "bg-danger",
  idle: "bg-subtle",
};

export const APPROVAL_LABEL = {
  bible: { title: "Approve the story bible", body: "The Director wrote the treatment, cast and places. Read it on the left, then approve to start casting and shooting." },
  storyboard: { title: "Approve the storyboard", body: "Keyframes for this episode are ready on the shot board. Approve to start shooting video." },
  cut: { title: "Approve the cut", body: "The episode is edited. Check it in the timeline below, then approve to publish it to your channel." },
} as const;

// ----------------------------------------------------------------------------- shots

export const SHOT_STATUS: Record<ShotDTO["status"], { label: string; state: PrintState; progress: number; warm?: boolean }> = {
  pending: { label: "Queued", state: "queued", progress: 0 },
  keyframing: { label: "Keyframe", state: "developing", progress: 0.2, warm: true },
  animating: { label: "Shooting", state: "developing", progress: 0.5, warm: true },
  reviewing: { label: "Checking", state: "developing", progress: 0.8, warm: true },
  post: { label: "Finishing", state: "developing", progress: 0.92, warm: true },
  ready: { label: "Printed", state: "printed", progress: 1 },
  failed: { label: "Failed", state: "ng", progress: 0 },
  skipped: { label: "Skipped", state: "queued", progress: 0 },
};

export function shotThumb(s: ShotDTO): { image: string | null; video: string | null } {
  const media = s.final ?? s.clip;
  const image = media?.posterUrl ?? media?.thumbnailUrl ?? s.keyframe?.thumbnailUrl ?? s.keyframe?.url ?? null;
  return { image, video: media?.kind === "video" ? media.url : null };
}

export function shotLabel(s: ShotDTO, episodeIndex: number): string {
  return `${episodeIndex + 1}${String.fromCharCode(65 + (s.index % 26))}${s.index >= 26 ? Math.floor(s.index / 26) : ""}`;
}

export function lastScore(s: ShotDTO): number | null {
  const v = s.qa[s.qa.length - 1];
  return v ? v.score : null;
}

// ----------------------------------------------------------------------------- episodes

export type ReelState = "aired" | "on_air" | "shooting" | "writing" | "failed";

export function reelState(e: EpisodeDTO, onAirId: string | null): ReelState {
  if (e.status === "failed") return "failed";
  if (e.status === "published") return e.id === onAirId ? "on_air" : "aired";
  if (e.status === "planned" || e.status === "scripting") return "writing";
  return "shooting";
}

export const EPISODE_STATUS_LABEL: Record<EpisodeDTO["status"], string> = {
  planned: "Planned",
  scripting: "Writing the script",
  storyboarding: "Storyboarding",
  generating: "Shooting",
  audio: "Recording sound",
  editing: "Editing",
  rendering: "Rendering",
  published: "Aired",
  failed: "Failed",
};

/** The episode currently on the channel: the latest published one. */
export function onAirEpisode(episodes: EpisodeDTO[]): EpisodeDTO | null {
  let best: EpisodeDTO | null = null;
  for (const e of episodes) if (e.status === "published" && (!best || e.index > best.index)) best = e;
  return best;
}

export function cssAspect(ar: string): string {
  const [w, h] = ar.split(":").map(Number);
  return w && h ? `${w} / ${h}` : "16 / 9";
}

export function coverOf(p: ProductionSummaryDTO): { image: string | null; video: string | null } {
  const c = p.cover;
  if (!c) return { image: null, video: null };
  return { image: c.posterUrl ?? c.thumbnailUrl ?? (c.kind === "image" ? c.url : null), video: c.kind === "video" ? c.url : null };
}
