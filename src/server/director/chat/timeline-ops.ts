/**
 * Pure timeline surgery for chat edits ("cut scene 2 shorter", "swap shots 3 and 4",
 * "black and white", "add this clip after shot 5"). Works on the episode's existing
 * (possibly hand-edited) timeline: picture clips are re-laid end to end after every change
 * and every clip that belongs to the same shot (dialogue, SFX, subtitles) moves with it.
 */
import { TRANSITIONS, timelineDurationMs, type Clip, type ImageClip, type Timeline, type TransitionType, type VideoClip } from "@/lib/timeline/schema";

export type PictureClip = VideoClip | ImageClip;

/** Which picture clip(s) an op targets: a shot key, a 1-based position in the cut, or a 1-based scene. */
export interface ClipTarget {
  shotKey?: string;
  shotNumber?: number;
  sceneNumber?: number;
}

export const COLOR_GRADES = {
  neutral: {},
  warm: { temperature: 0.35, saturation: 1.1 },
  cool: { temperature: -0.35, saturation: 0.95 },
  black_and_white: { saturation: 0, contrast: 1.15 },
  vivid: { saturation: 1.35, contrast: 1.1 },
  muted: { saturation: 0.7, contrast: 0.95 },
  dark: { brightness: -0.08, contrast: 1.15, gamma: 0.9 },
  bright: { brightness: 0.06, gamma: 1.1 },
  vintage: { saturation: 0.75, temperature: 0.25, contrast: 0.9 },
} as const;
export type ColorGrade = keyof typeof COLOR_GRADES;

export type TimelineOp =
  | { type: "trim"; target?: ClipTarget; startSec?: number; endSec?: number }
  | { type: "remove"; target: ClipTarget }
  | { type: "reorder"; target: ClipTarget; toPosition: number }
  | { type: "transition"; target: ClipTarget; transition: TransitionType; durationMs?: number }
  | { type: "title_card"; text: string | null }
  | { type: "subtitles"; enabled: boolean }
  | { type: "color_grade"; target?: ClipTarget; grade: ColorGrade }
  | { type: "speed"; target: ClipTarget; speed: number }
  | { type: "music_volume"; volume: number };

export interface OpContext {
  /** shotId -> sceneIndex (0-based), for scene targets. */
  sceneOf: Map<string, number>;
  /** shotId -> shot key. */
  keyOf: Map<string, string>;
  /** assetId -> full source duration (ms), so trims can be undone / extended. */
  sourceMs: Map<string, number>;
}

export interface OpResult {
  timeline: Timeline;
  applied: string[];
  skipped: string[];
}

const MIN_CLIP_MS = 500;

export function pictureTrack(t: Timeline) {
  return t.tracks.find((tr) => tr.type === "video" && tr.id === "video") ?? t.tracks.find((tr) => tr.type === "video");
}

export function pictureClips(t: Timeline): PictureClip[] {
  const track = pictureTrack(t);
  return (track?.clips ?? []).filter((c): c is PictureClip => c.type === "video" || c.type === "image").sort((a, b) => a.startMs - b.startMs);
}

export function clipLength(c: PictureClip): number {
  return c.type === "video" ? Math.max(1, Math.round((c.outMs - c.inMs) / (c.speed || 1))) : c.durationMs;
}

function clone(t: Timeline): Timeline {
  return structuredClone(t);
}

/** Resolve a target to picture clip ids (in cut order). */
export function resolveTarget(t: Timeline, target: ClipTarget | undefined, ctx: OpContext): string[] {
  const clips = pictureClips(t);
  if (!target || (target.shotKey === undefined && target.shotNumber === undefined && target.sceneNumber === undefined)) return [];
  if (target.shotKey) {
    const key = target.shotKey.toLowerCase();
    return clips.filter((c) => (c.shotId && ctx.keyOf.get(c.shotId)?.toLowerCase() === key) || c.label?.toLowerCase() === key).map((c) => c.id);
  }
  if (target.shotNumber !== undefined) {
    const c = clips[Math.round(target.shotNumber) - 1];
    return c ? [c.id] : [];
  }
  const scene = Math.round(target.sceneNumber!) - 1;
  return clips.filter((c) => c.shotId && ctx.sceneOf.get(c.shotId) === scene).map((c) => c.id);
}

/**
 * Lay picture clips end to end in their current order; clips of the same shot on other
 * tracks move by the same delta. Music is clamped to the new length, markers dropped past it.
 */
export function relayout(t: Timeline, order?: string[]): Timeline {
  const track = pictureTrack(t);
  if (!track) return t;
  const pics = pictureClips(t);
  const ordered = order ? (order.map((id) => pics.find((c) => c.id === id)).filter(Boolean) as PictureClip[]) : pics;
  for (const c of pics) if (!ordered.includes(c)) ordered.push(c);
  const deltas = new Map<string, number>();
  let at = 0;
  for (const c of ordered) {
    const delta = at - c.startMs;
    if (c.shotId) deltas.set(c.shotId, delta);
    c.startMs = at;
    at += clipLength(c);
  }
  const total = at;
  track.clips = [...ordered, ...track.clips.filter((c) => c.type !== "video" && c.type !== "image")];
  for (const tr of t.tracks) {
    if (tr === track) continue;
    tr.clips = tr.clips
      .map((c): Clip | null => {
        if (c.shotId && deltas.has(c.shotId)) {
          const d = deltas.get(c.shotId)!;
          const startMs = Math.max(0, c.startMs + d);
          return c.type === "subtitle" || c.type === "text" ? { ...c, startMs, endMs: Math.max(startMs + 1, c.endMs + d) } : { ...c, startMs };
        }
        if (c.type === "audio" && c.role === "music") {
          if (c.startMs >= total) return null;
          const maxLen = total - c.startMs;
          return c.outMs - c.inMs > maxLen ? { ...c, outMs: c.inMs + Math.max(1, maxLen) } : c;
        }
        if ((c.type === "subtitle" || c.type === "text") && c.startMs >= total) return null;
        return c;
      })
      .filter((c): c is Clip => !!c);
  }
  t.markers = t.markers.filter((m) => m.atMs < total);
  return t;
}

/** Remove every clip (all tracks) that belongs to the shot behind picture clip `clipId`. */
function removeClip(t: Timeline, clipId: string): void {
  const pic = pictureClips(t).find((c) => c.id === clipId);
  if (!pic) return;
  for (const tr of t.tracks) tr.clips = tr.clips.filter((c) => c.id !== clipId && !(pic.shotId && c.shotId === pic.shotId));
}

function findPicture(t: Timeline, id: string): PictureClip | undefined {
  return pictureClips(t).find((c) => c.id === id);
}

function describeTarget(target: ClipTarget | undefined): string {
  if (!target) return "the whole episode";
  if (target.shotKey) return `shot ${target.shotKey}`;
  if (target.shotNumber !== undefined) return `shot ${target.shotNumber}`;
  if (target.sceneNumber !== undefined) return `scene ${target.sceneNumber}`;
  return "the whole episode";
}

/** Apply ops in order. Never throws on a bad target: it is reported in `skipped`. */
export function applyTimelineOps(input: Timeline, ops: TimelineOp[], ctx: OpContext): OpResult {
  let t = clone(input);
  const applied: string[] = [];
  const skipped: string[] = [];
  for (const op of ops) {
    switch (op.type) {
      case "trim": {
        // No target = tighten the whole episode.
        const ids = op.target ? resolveTarget(t, op.target, ctx) : pictureClips(t).map((c) => c.id);
        if (!ids.length) {
          skipped.push(`trim: no ${describeTarget(op.target)} in this cut`);
          break;
        }
        // Scene trims spread the cut over the scene's shots.
        const share = ids.length;
        const startMs = Math.round(((op.startSec ?? 0) * 1000) / share);
        const endMs = Math.round(((op.endSec ?? 0) * 1000) / share);
        for (const id of ids) {
          const c = findPicture(t, id)!;
          if (c.type === "video") {
            const src = ctx.sourceMs.get(c.assetId) ?? c.outMs;
            const inMs = Math.max(0, Math.min(c.outMs - MIN_CLIP_MS, c.inMs + startMs));
            const outMs = Math.max(inMs + MIN_CLIP_MS, Math.min(src, c.outMs - endMs));
            c.inMs = inMs;
            c.outMs = outMs;
          } else {
            c.durationMs = Math.max(MIN_CLIP_MS, c.durationMs - startMs - endMs);
          }
        }
        t = relayout(t);
        const verb = (op.startSec ?? 0) + (op.endSec ?? 0) >= 0 ? "Trimmed" : "Extended";
        applied.push(`${verb} ${describeTarget(op.target)} by ${Math.abs((op.startSec ?? 0) + (op.endSec ?? 0)).toFixed(1)}s`);
        break;
      }
      case "remove": {
        const ids = resolveTarget(t, op.target, ctx);
        const remaining = pictureClips(t).length - ids.length;
        if (!ids.length || remaining < 1) {
          skipped.push(ids.length ? "remove: an episode needs at least one shot" : `remove: no ${describeTarget(op.target)} in this cut`);
          break;
        }
        for (const id of ids) removeClip(t, id);
        t = relayout(t);
        applied.push(`Removed ${describeTarget(op.target)}`);
        break;
      }
      case "reorder": {
        const ids = resolveTarget(t, op.target, ctx);
        if (!ids.length) {
          skipped.push(`reorder: no ${describeTarget(op.target)} in this cut`);
          break;
        }
        const order = pictureClips(t)
          .map((c) => c.id)
          .filter((id) => !ids.includes(id));
        const at = Math.max(0, Math.min(order.length, Math.round(op.toPosition) - 1));
        order.splice(at, 0, ...ids);
        t = relayout(t, order);
        applied.push(`Moved ${describeTarget(op.target)} to position ${at + 1}`);
        break;
      }
      case "transition": {
        const ids = resolveTarget(t, op.target, ctx);
        if (!ids.length || !(TRANSITIONS as readonly string[]).includes(op.transition)) {
          skipped.push(`transition: no ${describeTarget(op.target)} in this cut`);
          break;
        }
        const c = findPicture(t, ids[0]!)!;
        c.transitionIn = op.transition === "cut" ? undefined : { type: op.transition, durationMs: Math.max(100, Math.min(3000, op.durationMs ?? 600)) };
        applied.push(`${op.transition === "cut" ? "Hard cut" : `${op.transition.replace(/_/g, " ")} transition`} into ${describeTarget(op.target)}`);
        break;
      }
      case "title_card": {
        let titles = t.tracks.find((tr) => tr.type === "text");
        if (!titles) {
          titles = { id: "titles", type: "text", name: "Titles", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: [] };
          t.tracks.push(titles);
        }
        titles.clips = titles.clips.filter((c) => c.id !== "title");
        if (op.text?.trim()) {
          const first = pictureClips(t)[0];
          const len = Math.min(3500, Math.max(1500, (first ? clipLength(first) : 3000) - 300));
          titles.clips.unshift({ id: "title", type: "text", startMs: 400, endMs: 400 + len, text: op.text.trim().slice(0, 120), style: "title", position: "center" });
          applied.push(`Title card set to "${op.text.trim().slice(0, 60)}"`);
        } else applied.push("Removed the title card");
        break;
      }
      case "subtitles": {
        const subs = t.tracks.filter((tr) => tr.type === "subtitle");
        if (!subs.length) {
          skipped.push("subtitles: this cut has no subtitle track");
          break;
        }
        for (const tr of subs) tr.muted = !op.enabled;
        applied.push(op.enabled ? "Subtitles on" : "Subtitles off");
        break;
      }
      case "color_grade": {
        const ids = op.target ? resolveTarget(t, op.target, ctx) : pictureClips(t).map((c) => c.id);
        if (!ids.length) {
          skipped.push(`color grade: no ${describeTarget(op.target)} in this cut`);
          break;
        }
        const color = COLOR_GRADES[op.grade];
        for (const id of ids) {
          const c = findPicture(t, id)!;
          c.color = op.grade === "neutral" ? undefined : { ...color };
        }
        applied.push(`${op.grade.replace(/_/g, " ")} grade on ${describeTarget(op.target)}`);
        break;
      }
      case "speed": {
        const ids = resolveTarget(t, op.target, ctx);
        const speed = Math.max(0.25, Math.min(4, op.speed));
        const videos = ids.map((id) => findPicture(t, id)!).filter((c): c is VideoClip => c.type === "video");
        if (!videos.length) {
          skipped.push(`speed: no video clip for ${describeTarget(op.target)}`);
          break;
        }
        for (const c of videos) c.speed = speed;
        t = relayout(t);
        applied.push(`${speed < 1 ? "Slow motion" : "Sped up"} (${speed}x) on ${describeTarget(op.target)}`);
        break;
      }
      case "music_volume": {
        const v = Math.max(0, Math.min(2, op.volume));
        let n = 0;
        for (const tr of t.tracks) {
          for (const c of tr.clips) {
            if (c.type === "audio" && c.role === "music") {
              c.volume = v;
              n++;
            }
          }
        }
        if (n) applied.push(`Music volume set to ${Math.round(v * 100)}%`);
        else skipped.push("music volume: this cut has no music");
        break;
      }
    }
  }
  return { timeline: t, applied, skipped };
}

/** End of picture clip number `position` (1-based; 0 = start; past the end = the end). */
export function insertionPoint(t: Timeline, position: number | undefined): number {
  const pics = pictureClips(t);
  if (position === undefined || position >= pics.length) return pics.reduce((m, c) => Math.max(m, c.startMs + clipLength(c)), 0);
  if (position <= 0) return 0;
  const c = pics[position - 1]!;
  return c.startMs + clipLength(c);
}

/**
 * Splice `insert` (a mini timeline built for new shots / a generated clip, starting at 0)
 * into `base` at `atMs`: everything that starts at or after `atMs` moves right by the
 * inserted length; music keeps playing. Clip ids are prefixed to stay unique.
 */
export function spliceTimeline(base: Timeline, insert: Timeline, atMs: number, idPrefix: string): Timeline {
  const t = clone(base);
  const len = Math.max(0, ...pictureClips(insert).map((c) => c.startMs + clipLength(c)));
  if (len <= 0) return t;
  for (const tr of t.tracks) {
    for (const c of tr.clips) {
      if (c.type === "audio" && c.role === "music") continue;
      if (c.startMs >= atMs) {
        c.startMs += len;
        if (c.type === "subtitle" || c.type === "text") c.endMs += len;
      }
    }
  }
  t.markers = t.markers.map((m) => (m.atMs >= atMs ? { ...m, atMs: m.atMs + len } : m));
  for (const itr of insert.tracks) {
    if (itr.type === "text") continue; // no title cards mid-episode
    let target = t.tracks.find((tr) => tr.id === itr.id) ?? t.tracks.find((tr) => tr.type === itr.type);
    if (!target) {
      target = { ...itr, clips: [] };
      t.tracks.push(target);
    }
    for (const c of itr.clips) {
      if (c.type === "audio" && c.role === "music") continue;
      const moved = { ...c, id: `${idPrefix}-${c.id}`, startMs: c.startMs + atMs } as Clip;
      if (moved.type === "subtitle" || moved.type === "text") moved.endMs = (c as { endMs: number }).endMs + atMs;
      target.clips.push(moved);
    }
  }
  for (const tr of t.tracks) tr.clips.sort((a, b) => a.startMs - b.startMs);
  return t;
}

/** Replace the music bed over [fromMs, toMs) (whole episode by default) with one cue. */
export function replaceMusic(base: Timeline, assetId: string, cueMs: number, opts: { fromMs?: number; toMs?: number; volume?: number } = {}): Timeline {
  const t = clone(base);
  const total = timelineDurationMs(t);
  const from = Math.max(0, opts.fromMs ?? 0);
  const to = Math.min(total, opts.toMs ?? total);
  let music = t.tracks.find((tr) => tr.type === "audio" && tr.clips.some((c) => c.type === "audio" && c.role === "music")) ?? t.tracks.find((tr) => tr.id === "music");
  if (!music) {
    music = { id: "music", type: "audio", name: "Music", muted: false, locked: false, volume: 1, duckUnderDialogue: true, clips: [] };
    t.tracks.push(music);
  }
  const existing = music.clips.filter((c) => c.type === "audio" && c.role === "music");
  const volume = opts.volume ?? (existing[0]?.type === "audio" ? existing[0].volume : 0.35);
  const kept: Clip[] = [];
  for (const c of music.clips) {
    if (c.type !== "audio" || c.role !== "music") {
      kept.push(c);
      continue;
    }
    const end = c.startMs + (c.outMs - c.inMs);
    if (end <= from || c.startMs >= to) kept.push(c);
    else if (c.startMs < from) kept.push({ ...c, outMs: c.inMs + (from - c.startMs), fadeOutMs: Math.min(c.fadeOutMs || 600, from - c.startMs) });
    // clips starting inside the span are replaced
  }
  const len = Math.max(1, Math.min(cueMs, to - from));
  kept.push({ id: `m-chat-${from}`, type: "audio", startMs: from, label: "Music · director's cut", assetId, inMs: 0, outMs: len, volume, fadeInMs: from === 0 ? 1200 : 600, fadeOutMs: 1200, role: "music" });
  music.clips = kept.sort((a, b) => a.startMs - b.startMs);
  music.muted = false;
  return t;
}
