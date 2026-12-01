import type { AudioClip, Clip, Timeline, Track, VideoClip } from "@/lib/timeline/schema";

/** Lanes shown in the editor, top to bottom. */
export const LANES = ["Captions", "Picture", "Dialogue", "Score", "Effects", "Titles"] as const;
export type Lane = (typeof LANES)[number];

export function laneOf(t: Track): Lane {
  if (t.type === "subtitle") return "Captions";
  if (t.type === "video") return "Picture";
  if (t.type === "text") return "Titles";
  const roles = new Set(t.clips.map((c) => (c.type === "audio" ? (c as AudioClip).role : null)));
  const n = t.name.toLowerCase();
  if (/dialog|voice|speech|vo\b/.test(n) || roles.has("dialogue") || roles.has("voiceover")) return "Dialogue";
  if (/music|score/.test(n) || roles.has("music")) return "Score";
  return "Effects";
}

export function clipDur(c: Clip): number {
  switch (c.type) {
    case "video":
      return Math.max(1, Math.round((c.outMs - c.inMs) / c.speed));
    case "image":
      return c.durationMs;
    case "audio":
      return Math.max(1, c.outMs - c.inMs);
    default:
      return Math.max(1, c.endMs - c.startMs);
  }
}
export const clipEnd = (c: Clip) => c.startMs + clipDur(c);

/** Return a copy of the clip with a new start, keeping its duration. */
export function withStart(c: Clip, startMs: number): Clip {
  const s = Math.max(0, Math.round(startMs));
  if (c.type === "subtitle" || c.type === "text") return { ...c, startMs: s, endMs: s + (c.endMs - c.startMs) };
  return { ...c, startMs: s };
}

/** Set the clip's timeline duration by moving its end (trim right). */
export function withEnd(c: Clip, endMs: number): Clip {
  const min = 100;
  const dur = Math.max(min, Math.round(endMs - c.startMs));
  switch (c.type) {
    case "video":
      return { ...c, outMs: c.inMs + Math.round(dur * c.speed) };
    case "image":
      return { ...c, durationMs: dur };
    case "audio":
      return { ...c, outMs: c.inMs + dur };
    default:
      return { ...c, endMs: c.startMs + dur };
  }
}

/** Trim the left edge to a new timeline position (changes start and source in-point). */
export function withTrimStart(c: Clip, startMs: number): Clip {
  const end = clipEnd(c);
  const s = Math.max(0, Math.min(end - 100, Math.round(startMs)));
  const delta = s - c.startMs;
  switch (c.type) {
    case "video": {
      const inMs = Math.max(0, c.inMs + Math.round(delta * c.speed));
      return { ...c, startMs: s, inMs };
    }
    case "image":
      return { ...c, startMs: s, durationMs: end - s };
    case "audio":
      return { ...c, startMs: s, inMs: Math.max(0, c.inMs + delta) };
    default:
      return { ...c, startMs: s };
  }
}

export function splitClip(c: Clip, at: number, newId: string): [Clip, Clip] | null {
  if (at <= c.startMs + 100 || at >= clipEnd(c) - 100) return null;
  const left = withEnd(c, at);
  let right: Clip = { ...c, id: newId, startMs: at };
  if (c.type === "video") right = { ...right, inMs: c.inMs + Math.round((at - c.startMs) * c.speed), transitionIn: undefined } as VideoClip;
  else if (c.type === "audio") right = { ...right, inMs: c.inMs + (at - c.startMs), fadeInMs: 0 } as AudioClip;
  else if (c.type === "image") right = { ...right, durationMs: clipEnd(c) - at, transitionIn: undefined } as Clip;
  else right = { ...right, endMs: (c as { endMs: number }).endMs } as Clip;
  return [left, right];
}

export function clipLabel(c: Clip): string {
  if (c.type === "subtitle" || c.type === "text") return c.text;
  return c.label ?? (c.type === "audio" ? c.role : c.type);
}

export function findClip(t: Timeline, id: string | null): { track: Track; clip: Clip } | null {
  if (!id) return null;
  for (const track of t.tracks) {
    const clip = track.clips.find((c) => c.id === id);
    if (clip) return { track, clip };
  }
  return null;
}

export function mapClip(t: Timeline, id: string, fn: (c: Clip) => Clip): Timeline {
  return { ...t, tracks: t.tracks.map((tr) => (tr.clips.some((c) => c.id === id) ? { ...tr, clips: tr.clips.map((c) => (c.id === id ? fn(c) : c)) } : tr)) };
}

/** Pull everything after `from` left by `by` ms on one track (ripple delete). */
export function rippleTrack(track: Track, from: number, by: number): Track {
  return { ...track, clips: track.clips.map((c) => (c.startMs >= from ? withStart(c, c.startMs - by) : c)) };
}

export function uid(): string {
  return `c_${Math.random().toString(36).slice(2, 10)}`;
}
