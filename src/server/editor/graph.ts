import "server-only";
/**
 * Pure FFmpeg planning + filter-graph builders for the timeline renderer. Nothing in this
 * file touches the filesystem, the database or child processes, so every decision the
 * renderer makes (frame quantization, flattening of video tracks, transitions, chunking,
 * audio buses / lanes / ducking, loudness) is unit-testable without ffmpeg.
 *
 * Model (see docs/ARCHITECTURE.md §6 and research 07 §8):
 *  - Timeline positions are absolute. All visual boundaries are quantized to the output
 *    frame grid, audio to 48 kHz samples; audio of video clips is aligned to the frame grid
 *    so picture and sound stay in sync.
 *  - Video tracks are flattened into one sequence of "pieces" (clip portions or background
 *    gaps). Later video tracks are composited above earlier ones; on one track a later clip
 *    covers an earlier overlapping one. Clips are full-frame and opaque, so "topmost wins"
 *    is exactly what an overlay composite would produce.
 *  - A non-cut `transitionIn` blends from whatever was visible before the clip into the
 *    clip over [clip start, clip start + d]. The outgoing piece is extended by d frames
 *    ("tail", taken from source handles or a frozen last frame) so `xfade` has material.
 *  - Pieces are normalized to mezzanine files, assembled in chunks of <= 24 parts
 *    (xfade / concat), and chunks are concatenated with stream copy.
 */
import type {
  AudioClip,
  ImageClip,
  RenderSettings,
  TextClip,
  Timeline,
  TransitionType,
  VideoClip,
} from "@/lib/timeline/schema";

export const SAMPLE_RATE = 48_000;
/** Max parts (clip pieces / gaps) assembled in one chunk graph. */
export const MAX_PARTS_PER_CHUNK = 24;
/** Max audio items mixed in one lane-chunk graph. */
export const MAX_AUDIO_ITEMS_PER_CHUNK = 24;
/** Extra frames kept on the outgoing piece of a transition (xfade needs a little slack). */
export const TAIL_SLACK_FRAMES = 2;
/** Anti-click fade applied to every audio item edge that has no explicit fade. */
export const MIN_EDGE_FADE_MS = 5;

// ---------------------------------------------------------------------------
// Filtergraph escaping
// ---------------------------------------------------------------------------

/** Escape a value for the filter *option* parser (first level: `\`, `'`, `:`). */
export function escapeOptionValue(value: string): string {
  return value.replace(/[\\':]/g, (c) => `\\${c}`);
}

/** Escape a filter description for the *graph* parser (second level: `\ ' [ ] , ;`). */
export function escapeGraphValue(value: string): string {
  return value.replace(/[\\'[\],;]/g, (c) => `\\${c}`);
}

/** Fully escape an arbitrary option value (path, expression) for use inside -filter_complex. */
export function fv(value: string): string {
  return escapeGraphValue(escapeOptionValue(value));
}

/** Format seconds for ffmpeg (fixed precision, no exponent, trailing zeros trimmed). */
export function sec(value: number): string {
  const v = Math.abs(value) < 1e-9 ? 0 : value;
  return v.toFixed(6).replace(/\.?0+$/, "") || "0";
}

// ---------------------------------------------------------------------------
// Frame rate / time quantization
// ---------------------------------------------------------------------------

export interface FrameRate {
  num: number;
  den: number;
  /** Frames per second as a number. */
  value: number;
  /** ffmpeg rational expression, e.g. "24" or "24000/1001". */
  expr: string;
}

const NTSC_RATES: Array<[number, number]> = [
  [24000, 1001],
  [30000, 1001],
  [48000, 1001],
  [60000, 1001],
];

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) [x, y] = [y, x % y];
  return x || 1;
}

/** Exact rational for a timeline fps (snaps 23.976 / 29.97 / 59.94 to their NTSC rationals). */
export function frameRate(fps: number): FrameRate {
  if (!Number.isFinite(fps) || fps <= 0) throw new Error(`Invalid frame rate: ${fps}`);
  for (const [n, d] of NTSC_RATES) {
    if (Math.abs(fps - n / d) < 0.01) return { num: n, den: d, value: n / d, expr: `${n}/${d}` };
  }
  if (Math.abs(fps - Math.round(fps)) < 1e-6) {
    const n = Math.round(fps);
    return { num: n, den: 1, value: n, expr: String(n) };
  }
  const n = Math.round(fps * 1000);
  const g = gcd(n, 1000);
  return { num: n / g, den: 1000 / g, value: n / 1000, expr: `${n / g}/${1000 / g}` };
}

/** Nearest frame index for a time in ms. */
export function msToFrame(ms: number, rate: FrameRate): number {
  return Math.round((ms * rate.num) / (rate.den * 1000));
}

/** Smallest frame count that covers `ms` (never cuts content). */
export function msToFramesCeil(ms: number, rate: FrameRate): number {
  return Math.ceil((ms * rate.num) / (rate.den * 1000) - 1e-6);
}

export function frameToMs(frame: number, rate: FrameRate): number {
  return (frame * rate.den * 1000) / rate.num;
}

export function frameToSec(frame: number, rate: FrameRate): number {
  return (frame * rate.den) / rate.num;
}

/** Audio sample index aligned to a frame boundary. */
export function frameToSample(frame: number, rate: FrameRate): number {
  return Math.round((frame * SAMPLE_RATE * rate.den) / rate.num);
}

export function msToSample(ms: number): number {
  return Math.round((ms * SAMPLE_RATE) / 1000);
}

// ---------------------------------------------------------------------------
// Output geometry / colors
// ---------------------------------------------------------------------------

export const RESOLUTION_SHORT_SIDE: Record<RenderSettings["resolution"], number> = {
  "480p": 480,
  "720p": 720,
  "1080p": 1080,
  "1440p": 1440,
  "2160p": 2160,
};

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Output frame size: the short side comes from the requested resolution (preview = 480p),
 * the long side keeps the timeline's aspect ratio. Always even (yuv420p).
 */
export function outputSize(
  timeline: Pick<Timeline, "width" | "height">,
  resolution: RenderSettings["resolution"],
  preview = false,
): { width: number; height: number } {
  const short = preview ? 480 : RESOLUTION_SHORT_SIDE[resolution];
  const { width: w, height: h } = timeline;
  if (w >= h) return { width: Math.min(7680, even((short * w) / h)), height: even(short) };
  return { width: even(short), height: Math.min(7680, even((short * h) / w)) };
}

const NAMED_COLORS: Record<string, string> = {
  black: "000000",
  white: "ffffff",
  gray: "808080",
  grey: "808080",
  red: "ff0000",
  green: "008000",
  blue: "0000ff",
};

/** Normalize a CSS-ish color ("#rgb", "#rrggbb", "#rrggbbaa", a few names) to ffmpeg "0xRRGGBB". */
export function ffColor(input: string | undefined | null, fallback = "000000"): string {
  const raw = (input ?? "").trim().toLowerCase();
  if (NAMED_COLORS[raw]) return `0x${NAMED_COLORS[raw]}`;
  const hex = raw.replace(/^#|^0x/, "");
  if (/^[0-9a-f]{3}$/.test(hex)) return `0x${hex.split("").map((c) => c + c).join("")}`;
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(hex)) return `0x${hex.slice(0, 6)}`;
  return `0x${fallback}`;
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

const XFADE: Record<TransitionType, string | null> = {
  cut: null,
  fade: "fadeblack", // "fade" in our vocabulary is a dip to black
  fadewhite: "fadewhite",
  dissolve: "fade", // film-style cross dissolve (xfade "dissolve" is a pixel noise effect)
  wipeleft: "wipeleft",
  wiperight: "wiperight",
  slideleft: "slideleft",
  slideright: "slideright",
  circleopen: "circleopen",
  circleclose: "circleclose",
  radial: "radial",
  smoothleft: "smoothleft",
  smoothright: "smoothright",
  zoomin: "zoomin",
  pixelize: "pixelize",
  hblur: "hblur",
  whip: "hblur", // fast directional blur
};

/** xfade transition name for a timeline transition type (null = hard cut). */
export function xfadeTransition(type: TransitionType): string | null {
  // Unknown types (newer clients) degrade to a cross dissolve rather than failing the render.
  return Object.hasOwn(XFADE, type) ? XFADE[type] : "fade";
}

// ---------------------------------------------------------------------------
// Clip helpers
// ---------------------------------------------------------------------------

export type VisualClip = VideoClip | ImageClip;

/** Duration of a visual clip on the timeline (matches timelineDurationMs). */
export function visualClipDurationMs(clip: VisualClip): number {
  return clip.type === "video" ? Math.round((clip.outMs - clip.inMs) / clip.speed) : clip.durationMs;
}

/** Hard limits that keep a single timeline renderable on one worker. */
export const TIMELINE_LIMITS = {
  maxTracks: 64,
  maxClips: 5000,
  /** 4 hours. */
  maxDurationMs: 4 * 3600_000,
} as const;

/** Describe why a timeline exceeds TIMELINE_LIMITS, or null when it's within them. */
export function timelineLimitError(timeline: Timeline, durationMs: number): string | null {
  if (timeline.tracks.length > TIMELINE_LIMITS.maxTracks) {
    return `A timeline can have at most ${TIMELINE_LIMITS.maxTracks} tracks`;
  }
  const clips = timeline.tracks.reduce((n, t) => n + t.clips.length, 0);
  if (clips > TIMELINE_LIMITS.maxClips) return `A timeline can have at most ${TIMELINE_LIMITS.maxClips} clips`;
  if (durationMs > TIMELINE_LIMITS.maxDurationMs) {
    return `A timeline can be at most ${TIMELINE_LIMITS.maxDurationMs / 3600_000} hours long`;
  }
  return null;
}

/** Every asset id a timeline references (deduplicated, in first-use order). */
export function timelineAssetIds(timeline: Timeline): string[] {
  const ids = new Set<string>();
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      if (clip.type === "video" || clip.type === "image" || clip.type === "audio") ids.add(clip.assetId);
    }
  }
  return [...ids];
}

// ---------------------------------------------------------------------------
// Visual plan: flatten video tracks into pieces
// ---------------------------------------------------------------------------

export interface PieceTransition {
  type: TransitionType;
  /** xfade transition name. */
  xfade: string;
  /** Transition length in frames (>= 1). */
  frames: number;
}

interface PieceBase {
  index: number;
  /** Timeline frame range [startFrame, endFrame) this piece is visible for. */
  startFrame: number;
  endFrame: number;
  /** Extra frames rendered after endFrame as material for the next piece's transition. */
  tailFrames: number;
  /** Transition from the previous piece into this one. */
  transitionIn: PieceTransition | null;
}

export interface ClipPiece extends PieceBase {
  kind: "clip";
  clip: VisualClip;
  trackIndex: number;
  /** Frame at which the clip itself starts on the timeline. */
  clipStartFrame: number;
  /** Total frames of the clip (its full visible length if nothing covered it). */
  clipFrames: number;
  /** startFrame - clipStartFrame: how far into the clip this piece begins. */
  offsetFrames: number;
  /** Fade in from a solid color at the very start (a transitionIn with nothing before it). */
  fadeIn: { frames: number; color: string } | null;
}

export interface GapPiece extends PieceBase {
  kind: "gap";
}

export type VisualPiece = ClipPiece | GapPiece;

export type VideoPiece = ClipPiece & { clip: VideoClip };

export function isVideoPiece(p: VisualPiece): p is VideoPiece {
  return p.kind === "clip" && p.clip.type === "video";
}

/** Rendered length of a piece (own frames + tail). */
export function pieceRenderFrames(p: VisualPiece): number {
  return p.endFrame - p.startFrame + p.tailFrames;
}

interface PlacedClip {
  clip: VisualClip;
  trackIndex: number;
  order: number;
  startFrame: number;
  endFrame: number;
  fullFrames: number;
}

function outranks(a: PlacedClip, b: PlacedClip): boolean {
  if (a.trackIndex !== b.trackIndex) return a.trackIndex > b.trackIndex;
  if (a.startFrame !== b.startFrame) return a.startFrame > b.startFrame;
  return a.order > b.order;
}

/** Total output frames for a timeline (covers the end of the last clip on any track). */
export function timelineTotalFrames(durationMs: number, rate: FrameRate): number {
  return Math.max(1, msToFramesCeil(durationMs, rate));
}

/**
 * Flatten every track's video/image clips into a contiguous list of pieces covering
 * [0, totalFrames). Gaps become background pieces. `muted` silences a video track's sound
 * (see planAudio) but keeps its picture — the schema has no separate visibility flag.
 */
export function planVisual(timeline: Timeline, rate: FrameRate, totalFrames: number): VisualPiece[] {
  const placed: PlacedClip[] = [];
  let order = 0;
  timeline.tracks.forEach((track, trackIndex) => {
    for (const clip of track.clips) {
      if (clip.type !== "video" && clip.type !== "image") continue;
      const durMs = visualClipDurationMs(clip);
      if (!(durMs > 0)) continue;
      const startFrame = msToFrame(clip.startMs, rate);
      const fullEnd = msToFrame(clip.startMs + durMs, rate);
      const endFrame = Math.min(totalFrames, fullEnd);
      if (endFrame <= startFrame) continue;
      placed.push({ clip, trackIndex, order: order++, startFrame, endFrame, fullFrames: fullEnd - startFrame });
    }
  });

  const bounds = new Set<number>([0, totalFrames]);
  for (const p of placed) {
    bounds.add(Math.max(0, Math.min(totalFrames, p.startFrame)));
    bounds.add(Math.max(0, Math.min(totalFrames, p.endFrame)));
  }
  const sorted = [...bounds].sort((a, b) => a - b);

  type Span = { start: number; end: number; top: PlacedClip | null };
  const spans: Span[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i]!;
    const end = sorted[i + 1]!;
    if (end <= start) continue;
    let top: PlacedClip | null = null;
    for (const p of placed) {
      if (p.startFrame <= start && p.endFrame >= end && (!top || outranks(p, top))) top = p;
    }
    const last = spans[spans.length - 1];
    if (last && last.top === top && last.end === start) last.end = end;
    else spans.push({ start, end, top });
  }

  const pieces: VisualPiece[] = spans.map((s, index) =>
    s.top
      ? {
          kind: "clip",
          index,
          startFrame: s.start,
          endFrame: s.end,
          tailFrames: 0,
          transitionIn: null,
          clip: s.top.clip,
          trackIndex: s.top.trackIndex,
          clipStartFrame: s.top.startFrame,
          clipFrames: s.top.fullFrames,
          offsetFrames: s.start - s.top.startFrame,
          fadeIn: null,
        }
      : { kind: "gap", index, startFrame: s.start, endFrame: s.end, tailFrames: 0, transitionIn: null },
  );

  const background = ffColor(timeline.background);
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i]!;
    if (piece.kind !== "clip" || piece.offsetFrames !== 0) continue;
    const t = piece.clip.transitionIn;
    if (!t || t.type === "cut" || t.durationMs <= 0) continue;
    const own = piece.endFrame - piece.startFrame;
    const frames = Math.min(msToFrame(t.durationMs, rate), own - 1);
    if (frames < 1) continue;
    if (i === 0) {
      piece.fadeIn = { frames, color: t.type === "fadewhite" ? "0xffffff" : background };
      continue;
    }
    piece.transitionIn = { type: t.type, xfade: xfadeTransition(t.type) ?? "fade", frames };
    pieces[i - 1]!.tailFrames = frames + TAIL_SLACK_FRAMES;
  }
  return pieces;
}

// ---------------------------------------------------------------------------
// Chunking
// ---------------------------------------------------------------------------

export interface ChunkPart {
  pieceIndex: number;
  /** Frame range within the piece's rendered stream (0 = piece.startFrame). */
  from: number;
  to: number;
  /** Transition into this part from the previous part of the chunk. */
  transitionIn: PieceTransition | null;
  /** A lead-in part only supplies the outgoing side of the chunk's first transition. */
  leadIn: boolean;
}

export interface ChunkPlan {
  index: number;
  /** Timeline frames this chunk outputs: [startFrame, endFrame). */
  startFrame: number;
  endFrame: number;
  parts: ChunkPart[];
}

/**
 * Split pieces into chunks of at most `maxParts` parts. A chunk boundary at a transition
 * gives the next chunk a lead-in part (the outgoing piece's tail) and an xfade at offset 0,
 * which is frame-identical to rendering the transition in one graph.
 */
export function planChunks(pieces: VisualPiece[], maxParts = MAX_PARTS_PER_CHUNK): ChunkPlan[] {
  if (maxParts < 2) throw new Error("maxParts must be >= 2");
  const chunks: ChunkPlan[] = [];
  let parts: ChunkPart[] = [];
  let chunkStart = 0;

  const close = (endFrame: number) => {
    chunks.push({ index: chunks.length, startFrame: chunkStart, endFrame, parts });
    parts = [];
  };

  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i]!;
    const own = piece.endFrame - piece.startFrame;
    const next = pieces[i + 1];
    const withTail = next?.transitionIn ? own + piece.tailFrames : own;
    if (parts.length >= maxParts) {
      // The last part always belongs to piece i-1; its tail moves to the next chunk's lead-in.
      const prev = pieces[i - 1]!;
      const prevOwn = prev.endFrame - prev.startFrame;
      const last = parts[parts.length - 1]!;
      last.to = Math.min(last.to, prevOwn);
      close(piece.startFrame);
      chunkStart = piece.startFrame;
      if (piece.transitionIn) {
        parts.push({ pieceIndex: i - 1, from: prevOwn, to: prevOwn + prev.tailFrames, transitionIn: null, leadIn: true });
      }
    }
    parts.push({ pieceIndex: i, from: 0, to: withTail, transitionIn: piece.transitionIn, leadIn: false });
  }
  if (parts.length) {
    const lastPiece = pieces[pieces.length - 1]!;
    close(lastPiece.endFrame);
  }
  return chunks;
}

/** Frames a chunk outputs. */
export function chunkFrames(c: ChunkPlan): number {
  return c.endFrame - c.startFrame;
}

// ---------------------------------------------------------------------------
// Per-piece normalization (mezzanine) filters
// ---------------------------------------------------------------------------

export interface GradeOptions {
  /** Resolve a LUT / look id to a filter chain (null = unknown, ignored). */
  look?: (id: string) => string | null;
}

/** Color grade filters for a clip's `color` settings. */
export function gradeFilters(color: VisualClip["color"], opts: GradeOptions = {}): string[] {
  if (!color) return [];
  const out: string[] = [];
  const eq: string[] = [];
  if (color.brightness !== undefined && color.brightness !== 0) eq.push(`brightness=${color.brightness}`);
  if (color.contrast !== undefined && color.contrast !== 1) eq.push(`contrast=${color.contrast}`);
  if (color.saturation !== undefined && color.saturation !== 1) eq.push(`saturation=${color.saturation}`);
  if (color.gamma !== undefined && color.gamma !== 1) eq.push(`gamma=${color.gamma}`);
  if (eq.length) out.push(`eq=${eq.join(":")}`);
  if (color.temperature !== undefined && color.temperature !== 0) {
    // colortemperature: lower Kelvin = warmer. +1 -> 4000 K, -1 -> 10000 K, 0 -> 6500 K (neutral).
    const t = Math.max(-1, Math.min(1, color.temperature));
    const kelvin = t > 0 ? 6500 - t * 2500 : 6500 - t * 3500;
    out.push(`colortemperature=temperature=${Math.round(kelvin)}`);
  }
  if (color.lut && opts.look) {
    const look = opts.look(color.lut);
    if (look) out.push(look);
  }
  return out;
}

export interface NormalizeContext {
  rate: FrameRate;
  width: number;
  height: number;
  /** ffmpeg color for letterboxing. */
  background: string;
  grade?: GradeOptions;
  /** Upscale factor for zoompan (sub-pixel smooth Ken Burns). */
  zoompanScale?: number;
}

function fitFilters(fit: "cover" | "contain", ctx: NormalizeContext, W = ctx.width, H = ctx.height): string[] {
  // Square pixels first so aspect math is right for anamorphic sources.
  const sar = `scale=${fv("if(gt(sar,1),iw*sar,iw)")}:${fv("if(lt(sar,1),ih/sar,ih)")}`;
  if (fit === "cover") {
    return [sar, "setsar=1", `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos`, `crop=${W}:${H}`];
  }
  return [
    sar,
    "setsar=1",
    `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos`,
    `pad=${W}:${H}:${fv("(ow-iw)/2")}:${fv("(oh-ih)/2")}:color=${ctx.background}`,
  ];
}

function fadeInFilter(piece: ClipPiece): string[] {
  if (!piece.fadeIn) return [];
  return [`fade=t=in:s=0:n=${piece.fadeIn.frames}:color=${piece.fadeIn.color}`];
}

/**
 * Mezzanine filter for a video clip piece. Input 0 must be opened with `-ss <srcStart>`
 * (see videoPieceSource). Output: exactly `frames` CFR yuv420p frames at WxH.
 */
export function videoPieceFilter(piece: VideoPiece, frames: number, ctx: NormalizeContext): string {
  const speed = piece.clip.speed;
  const chain = [
    speed === 1 ? "setpts=PTS-STARTPTS" : `setpts=${fv(`(PTS-STARTPTS)/${speed}`)}`,
    `fps=${ctx.rate.expr}`,
    ...fitFilters(piece.clip.fit, ctx),
    "setsar=1",
    ...gradeFilters(piece.clip.color, ctx.grade),
    "format=yuv420p",
    // Freeze the last frame when the source runs out (no handles / short media).
    `tpad=stop_mode=clone:stop_duration=${sec(frameToSec(frames, ctx.rate) + 1)}`,
    `trim=end_frame=${frames}`,
    "setpts=PTS-STARTPTS",
    ...fadeInFilter(piece),
  ];
  return `[0:v]${chain.join(",")}[v]`;
}

/** Source window for a video piece: where to seek and how much media to read. */
export function videoPieceSource(piece: VideoPiece, frames: number, rate: FrameRate): { startMs: number; durationMs: number } {
  const frameMs = frameToMs(1, rate);
  const startMs = piece.clip.inMs + piece.offsetFrames * frameMs * piece.clip.speed;
  const durationMs = frames * frameMs * piece.clip.speed;
  return { startMs, durationMs };
}

export type KenBurns = ImageClip["motion"];

/** zoompan expressions for a Ken Burns move; `k0` = clip frame of this piece's first frame. */
export function kenBurnsExpr(motion: KenBurns, clipFrames: number, k0: number): { z: string; x: string; y: string } {
  const p = `min(1,(on+${k0})/${Math.max(1, clipFrames - 1)})`;
  const cx = "iw/2-(iw/zoom/2)";
  const cy = "ih/2-(ih/zoom/2)";
  switch (motion) {
    case "zoom_in":
      return { z: `1+0.18*${p}`, x: cx, y: cy };
    case "zoom_out":
      return { z: `1.18-0.18*${p}`, x: cx, y: cy };
    case "pan_left":
      return { z: "1.12", x: `(iw-iw/zoom)*(1-${p})`, y: cy };
    case "pan_right":
      return { z: "1.12", x: `(iw-iw/zoom)*${p}`, y: cy };
    case "pan_up":
      return { z: "1.12", x: cx, y: `(ih-ih/zoom)*(1-${p})` };
    case "pan_down":
      return { z: "1.12", x: cx, y: `(ih-ih/zoom)*${p}` };
    default:
      return { z: "1", x: "0", y: "0" };
  }
}

/**
 * Mezzanine filter for a still (image clip, or a video clip whose source is a still / a
 * frozen frame). Input 0 is the image. Output: exactly `frames` frames.
 */
export function imagePieceFilter(
  piece: ClipPiece,
  frames: number,
  ctx: NormalizeContext,
  motionOverride?: KenBurns,
): string {
  const motion: KenBurns = motionOverride ?? (piece.clip.type === "image" ? piece.clip.motion : "none");
  const { width: W, height: H } = ctx;
  const k = motion === "none" ? 1 : Math.max(1, Math.min(ctx.zoompanScale ?? 3, Math.floor(8192 / Math.max(W, H))));
  const { z, x, y } = kenBurnsExpr(motion, piece.clipFrames, piece.offsetFrames);
  const chain = [
    "trim=end_frame=1",
    // Fit straight to the zoompan working size so high-res stills keep their detail.
    ...fitFilters(piece.clip.fit, ctx, W * k, H * k),
    "setsar=1",
    `zoompan=z=${fv(z)}:x=${fv(x)}:y=${fv(y)}:d=${frames}:s=${W}x${H}:fps=${ctx.rate.expr}`,
    "setsar=1",
    ...gradeFilters(piece.clip.color, ctx.grade),
    "format=yuv420p",
    `trim=end_frame=${frames}`,
    "setpts=PTS-STARTPTS",
    ...fadeInFilter(piece),
  ];
  return `[0:v]${chain.join(",")}[v]`;
}

// ---------------------------------------------------------------------------
// Chunk assembly graph
// ---------------------------------------------------------------------------

export interface ChunkGraph {
  /** Piece indexes whose mezzanine files are inputs, in input order. */
  inputs: number[];
  filter: string;
  /** Output label (without brackets). */
  out: string;
  frames: number;
}

/**
 * Assemble one chunk: trim each part out of its mezzanine (or generate a background gap),
 * join with concat (cuts) and xfade (transitions), then apply overlays in absolute time.
 */
export function buildChunkGraph(
  chunk: ChunkPlan,
  pieces: VisualPiece[],
  ctx: { rate: FrameRate; width: number; height: number; background: string; overlays: string[] },
): ChunkGraph {
  const f: string[] = [];
  const inputs: number[] = [];
  const labels: string[] = [];
  // xfade needs identical timebases on both inputs; concat outputs AV_TIME_BASE, so every
  // stream entering a join is pinned to 1/fps.
  const tb = `settb=${ctx.rate.den}/${ctx.rate.num}`;
  chunk.parts.forEach((part, i) => {
    const piece = pieces[part.pieceIndex]!;
    const n = part.to - part.from;
    const label = `p${i}`;
    if (piece.kind === "gap") {
      f.push(
        `color=c=${ctx.background}:s=${ctx.width}x${ctx.height}:r=${ctx.rate.expr},format=yuv420p,setsar=1,trim=end_frame=${n},setpts=PTS-STARTPTS,${tb}[${label}]`,
      );
    } else {
      const k = inputs.length;
      inputs.push(part.pieceIndex);
      const trim = part.from > 0 ? `trim=start_frame=${part.from}:end_frame=${part.to}` : `trim=end_frame=${part.to}`;
      // tpad+trim guard: a part is always exactly n frames even if its mezzanine came out short.
      f.push(
        `[${k}:v]fps=${ctx.rate.expr},${trim},setpts=PTS-STARTPTS,setsar=1,format=yuv420p,` +
          `tpad=stop_mode=clone:stop_duration=${sec(frameToSec(n, ctx.rate) + 0.5)},trim=end_frame=${n},${tb}[${label}]`,
      );
    }
    labels.push(label);
  });

  // Groups of parts joined by cuts; groups are joined by transitions.
  type Group = { labels: string[]; firstPart: number };
  const groups: Group[] = [];
  chunk.parts.forEach((part, i) => {
    if (i === 0 || part.transitionIn) groups.push({ labels: [labels[i]!], firstPart: i });
    else groups[groups.length - 1]!.labels.push(labels[i]!);
  });
  const groupLabel = (g: Group, gi: number): string => {
    if (g.labels.length === 1) return g.labels[0]!;
    const l = `g${gi}`;
    f.push(`${g.labels.map((x) => `[${x}]`).join("")}concat=n=${g.labels.length}:v=1:a=0,${tb}[${l}]`);
    return l;
  };

  let acc = groupLabel(groups[0]!, 0);
  const leadIn = chunk.parts[0]!.leadIn;
  for (let gi = 1; gi < groups.length; gi++) {
    const g = groups[gi]!;
    const part = chunk.parts[g.firstPart]!;
    const t = part.transitionIn!;
    const piece = pieces[part.pieceIndex]!;
    const offsetFrames = leadIn && gi === 1 ? 0 : piece.startFrame - chunk.startFrame;
    const next = groupLabel(g, gi);
    const out = `x${gi}`;
    f.push(
      `[${acc}][${next}]xfade=transition=${t.xfade}:duration=${sec(frameToSec(t.frames, ctx.rate))}:offset=${sec(frameToSec(offsetFrames, ctx.rate))}[${out}]`,
    );
    acc = out;
  }

  const frames = chunk.endFrame - chunk.startFrame;
  const tail: string[] = [];
  if (ctx.overlays.length) {
    // Shift to absolute timeline time so drawtext/ass windows use timeline seconds.
    tail.push(`setpts=${fv(`PTS+${sec(frameToSec(chunk.startFrame, ctx.rate))}/TB`)}`, ...ctx.overlays, "setpts=PTS-STARTPTS");
  }
  tail.push(
    "format=yuv420p",
    `tpad=stop_mode=clone:stop_duration=${sec(frameToSec(1, ctx.rate) * 4)}`,
    `trim=end_frame=${frames}`,
    "setpts=PTS-STARTPTS",
  );
  f.push(`[${acc}]${tail.join(",")}[vout]`);
  return { inputs, filter: f.join(";"), out: "vout", frames };
}

// ---------------------------------------------------------------------------
// Text overlays (drawtext)
// ---------------------------------------------------------------------------

export interface FontChoice {
  /** Font file path, or null to use the fontconfig family. */
  file: string | null;
  family: string;
}

export interface TextLayout {
  clipId: string;
  startSec: number;
  endSec: number;
  lines: string[];
  fontSize: number;
  bold: boolean;
  lineHeight: number;
  align: "center" | "left";
  x: number;
  yTop: number;
  box: { color: string; border: number } | null;
  fadeSec: number;
  shadow: number;
  border: number;
}

/** Greedy word wrap with hard breaks for very long words; keeps explicit newlines. */
export function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const limit = Math.max(4, Math.floor(maxChars));
  const out: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push("");
      continue;
    }
    let line = "";
    for (let word of words) {
      while (word.length > limit) {
        if (line) {
          out.push(line);
          line = "";
        }
        out.push(word.slice(0, limit));
        word = word.slice(limit);
      }
      if (!line) line = word;
      else if (line.length + 1 + word.length <= limit) line += ` ${word}`;
      else {
        out.push(line);
        line = word;
      }
    }
    if (line) out.push(line);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  while (out.length && out[0] === "") out.shift();
  if (out.length > maxLines) {
    const kept = out.slice(0, maxLines);
    const last = kept[maxLines - 1]!;
    kept[maxLines - 1] = last.length > limit - 1 ? `${last.slice(0, limit - 1)}…` : `${last}…`;
    return kept;
  }
  return out;
}

const TEXT_STYLES: Record<
  TextClip["style"],
  { size: number; bold: boolean; line: number; box: number | null; fade: number; maxLines: number; upper?: boolean }
> = {
  title: { size: 0.085, bold: true, line: 1.22, box: null, fade: 0.5, maxLines: 4 },
  "subtitle-card": { size: 0.05, bold: false, line: 1.35, box: 0.55, fade: 0.25, maxLines: 6 },
  "lower-third": { size: 0.045, bold: true, line: 1.35, box: 0.6, fade: 0.3, maxLines: 3 },
  credits: { size: 0.045, bold: false, line: 1.5, box: null, fade: 0.6, maxLines: 18 },
  chapter: { size: 0.06, bold: true, line: 1.3, box: 0.35, fade: 0.4, maxLines: 3, upper: true },
};

/** Lay out a text clip in output pixels (title-safe margins, wrapping, style). */
export function layoutTextClip(clip: TextClip, width: number, height: number): TextLayout | null {
  const startSec = clip.startMs / 1000;
  const endSec = clip.endMs / 1000;
  if (!(endSec > startSec) || !clip.text.trim()) return null;
  const style = TEXT_STYLES[clip.style] ?? TEXT_STYLES.title;
  const base = Math.min(width, height);
  const fontSize = Math.max(12, Math.round(base * style.size));
  const lineHeight = Math.round(fontSize * style.line);
  const position = clip.style === "lower-third" && clip.position === "center" ? "lower-left" : clip.position;
  const align: "center" | "left" = position === "lower-left" ? "left" : "center";
  const maxWidth = align === "left" ? width * 0.6 : width * 0.84;
  const charW = fontSize * (style.bold ? 0.6 : 0.56);
  const text = style.upper ? clip.text.toUpperCase() : clip.text;
  const lines = wrapText(text, maxWidth / charW, style.maxLines);
  if (!lines.length) return null;
  const blockH = lines.length * lineHeight;
  const safeY = Math.round(height * 0.08);
  let yTop: number;
  switch (position) {
    case "top":
      yTop = safeY;
      break;
    case "bottom":
      yTop = height - Math.round(height * 0.12) - blockH;
      break;
    case "lower-left":
      yTop = Math.min(Math.round(height * 0.7), height - safeY - blockH);
      break;
    default:
      yTop = Math.round((height - blockH) / 2);
  }
  yTop = Math.max(safeY / 2, yTop);
  const duration = endSec - startSec;
  return {
    clipId: clip.id,
    startSec,
    endSec,
    lines,
    fontSize,
    bold: style.bold,
    lineHeight,
    align,
    x: Math.round(width * 0.07),
    yTop: Math.round(yTop),
    box: style.box === null ? null : { color: `black@${style.box}`, border: Math.round(fontSize * 0.35) },
    fadeSec: Math.min(style.fade, duration / 4),
    shadow: Math.max(1, Math.round(base / 540)),
    border: style.box === null ? Math.max(1, Math.round(base / 400)) : 0,
  };
}

/** Opacity envelope (fade in/out) for drawtext `alpha`. */
export function fadeAlphaExpr(startSec: number, endSec: number, fadeSec: number): string {
  if (fadeSec <= 0) return "1";
  const S = sec(startSec);
  const E = sec(endSec);
  const F = sec(fadeSec);
  return `max(0,min(1,min((t-${S})/${F},(${E}-t)/${F})))`;
}

/**
 * drawtext filters for one laid-out text clip. `lineFile(i)` names the file holding line i
 * (drawtext reads text from files with expansion disabled, so user text needs no escaping).
 */
export function drawtextFilters(layout: TextLayout, font: FontChoice, lineFile: (i: number) => string): string[] {
  const fontOpt = font.file ? `fontfile=${fv(font.file)}` : `font=${fv(font.family)}`;
  const enable = fv(`between(t,${sec(layout.startSec)},${sec(layout.endSec)})`);
  const alpha = fv(fadeAlphaExpr(layout.startSec, layout.endSec, layout.fadeSec));
  return layout.lines.map((line, i) => {
    if (!line) return null;
    const opts = [
      fontOpt,
      `textfile=${fv(lineFile(i))}`,
      "expansion=none",
      `fontsize=${layout.fontSize}`,
      "fontcolor=white",
      `x=${layout.align === "center" ? fv("(w-text_w)/2") : layout.x}`,
      `y=${layout.yTop + i * layout.lineHeight + Math.round((layout.lineHeight - layout.fontSize) / 2)}`,
      `alpha=${alpha}`,
      `shadowcolor=black@0.55:shadowx=${layout.shadow}:shadowy=${layout.shadow}`,
      ...(layout.border ? [`borderw=${layout.border}:bordercolor=black@0.45`] : []),
      ...(layout.box ? [`box=1:boxcolor=${layout.box.color}:boxborderw=${layout.box.border}`] : []),
      `enable=${enable}`,
    ];
    return `drawtext=${opts.join(":")}`;
  }).filter((x): x is string => x !== null);
}

// ---------------------------------------------------------------------------
// Audio planning
// ---------------------------------------------------------------------------

export type AudioBus = "dialogue" | "ducked" | "main";

export interface AudioItem {
  /** Clip id (video clip source audio or audio clip). */
  id: string;
  assetId: string;
  bus: AudioBus;
  /** Position on the timeline. */
  startSample: number;
  /** Output length. */
  lengthSamples: number;
  /** Source offset to start reading from. */
  srcStartMs: number;
  /** Playback speed (atempo). */
  tempo: number;
  gain: number;
  fadeInSamples: number;
  fadeOutSamples: number;
}

export interface AudioPlan {
  items: AudioItem[];
  totalSamples: number;
  /** Merged dialogue intervals in seconds (for volume-automation ducking). */
  dialogueIntervals: Array<[number, number]>;
}

const DIALOGUE_ROLES = new Set<AudioClip["role"]>(["dialogue", "voiceover"]);

function clampFades(item: AudioItem): AudioItem {
  const min = msToSample(MIN_EDGE_FADE_MS);
  const len = item.lengthSamples;
  let fi = Math.max(item.fadeInSamples, Math.min(min, Math.floor(len / 4)));
  let fo = Math.max(item.fadeOutSamples, Math.min(min, Math.floor(len / 4)));
  if (fi + fo > len) {
    const scale = len / (fi + fo);
    fi = Math.floor(fi * scale);
    fo = Math.floor(fo * scale);
  }
  return { ...item, fadeInSamples: fi, fadeOutSamples: fo };
}

/**
 * Collect audio items from every non-muted track: source audio of video clips (aligned to
 * the frame grid, cross-faded under picture transitions) and audio clips. Buses:
 * dialogue/voiceover clips -> "dialogue" (never ducked); other items on tracks with
 * `duckUnderDialogue` -> "ducked" (only when there is dialogue); everything else -> "main".
 */
export function planAudio(
  timeline: Timeline,
  rate: FrameRate,
  totalFrames: number,
  pieces: VisualPiece[],
  hasAudio: (assetId: string) => boolean,
): AudioPlan {
  const totalSamples = frameToSample(totalFrames, rate);
  const items: AudioItem[] = [];

  // Picture transitions extend the outgoing clip's sound (fading out) under the incoming clip.
  const audioTail = new Map<string, number>();
  for (let i = 1; i < pieces.length; i++) {
    const cur = pieces[i]!;
    const prev = pieces[i - 1]!;
    if (!cur.transitionIn || prev.kind !== "clip") continue;
    if (prev.endFrame === prev.clipStartFrame + prev.clipFrames) audioTail.set(prev.clip.id, cur.transitionIn.frames);
  }
  const transitionFadeIn = new Map<string, number>();
  for (const p of pieces) {
    if (p.kind === "clip" && p.offsetFrames === 0) {
      if (p.transitionIn) transitionFadeIn.set(p.clip.id, p.transitionIn.frames);
      else if (p.fadeIn) transitionFadeIn.set(p.clip.id, p.fadeIn.frames);
    }
  }

  const anyDialogue = timeline.tracks.some(
    (t) => !t.muted && t.clips.some((c) => c.type === "audio" && DIALOGUE_ROLES.has(c.role) && c.volume * t.volume > 0),
  );

  for (const track of timeline.tracks) {
    if (track.muted || track.volume <= 0) continue;
    for (const clip of track.clips) {
      if (clip.type === "video") {
        const gain = clip.volume * track.volume;
        if (!clip.useSourceAudio || gain <= 0 || !hasAudio(clip.assetId)) continue;
        const durMs = visualClipDurationMs(clip);
        if (!(durMs > 0)) continue;
        const sF = msToFrame(clip.startMs, rate);
        const eF = msToFrame(clip.startMs + durMs, rate);
        if (eF <= sF || sF >= totalFrames) continue;
        const tail = audioTail.get(clip.id) ?? 0;
        const endF = Math.min(totalFrames, eF + tail);
        const startSample = frameToSample(sF, rate);
        const lengthSamples = frameToSample(endF, rate) - startSample;
        if (lengthSamples <= 0) continue;
        const fadeInFrames = transitionFadeIn.get(clip.id) ?? 0;
        items.push(
          clampFades({
            id: clip.id,
            assetId: clip.assetId,
            bus: track.duckUnderDialogue && anyDialogue ? "ducked" : "main",
            startSample,
            lengthSamples,
            srcStartMs: clip.inMs,
            tempo: clip.speed,
            gain,
            fadeInSamples: fadeInFrames ? frameToSample(fadeInFrames, rate) : 0,
            fadeOutSamples: tail ? frameToSample(Math.min(tail, endF - eF), rate) : 0,
          }),
        );
      } else if (clip.type === "audio") {
        const gain = clip.volume * track.volume;
        const durMs = clip.outMs - clip.inMs;
        if (gain <= 0 || !(durMs > 0) || !hasAudio(clip.assetId)) continue;
        const startSample = msToSample(clip.startMs);
        if (startSample >= totalSamples) continue;
        const lengthSamples = Math.min(msToSample(durMs), totalSamples - startSample);
        if (lengthSamples <= 0) continue;
        const dialogue = DIALOGUE_ROLES.has(clip.role);
        items.push(
          clampFades({
            id: clip.id,
            assetId: clip.assetId,
            bus: dialogue ? "dialogue" : track.duckUnderDialogue && anyDialogue ? "ducked" : "main",
            startSample,
            lengthSamples,
            srcStartMs: clip.inMs,
            tempo: 1,
            gain,
            fadeInSamples: msToSample(clip.fadeInMs),
            fadeOutSamples: msToSample(clip.fadeOutMs),
          }),
        );
      }
    }
  }

  items.sort((a, b) => a.startSample - b.startSample || a.id.localeCompare(b.id));
  const dialogue = items
    .filter((i) => i.bus === "dialogue")
    .map((i): [number, number] => [i.startSample / SAMPLE_RATE, (i.startSample + i.lengthSamples) / SAMPLE_RATE]);
  return { items, totalSamples, dialogueIntervals: mergeIntervals(dialogue, 0) };
}

/** Merge overlapping intervals (and those closer than `gap` seconds). */
export function mergeIntervals(intervals: Array<[number, number]>, gap: number): Array<[number, number]> {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1] + gap) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

/** Interval partitioning: lanes of non-overlapping items (first-fit by start time). */
export function partitionLanes(items: AudioItem[]): AudioItem[][] {
  const lanes: AudioItem[][] = [];
  const ends: number[] = [];
  for (const item of [...items].sort((a, b) => a.startSample - b.startSample)) {
    let lane = ends.findIndex((end) => end <= item.startSample);
    if (lane < 0) {
      lane = lanes.length;
      lanes.push([]);
      ends.push(0);
    }
    lanes[lane]!.push(item);
    ends[lane] = item.startSample + item.lengthSamples;
  }
  return lanes;
}

export interface AudioChunk {
  startSample: number;
  endSample: number;
  items: AudioItem[];
}

/** Split one lane into contiguous chunks of at most `maxItems` items covering [0, total). */
export function planLaneChunks(lane: AudioItem[], totalSamples: number, maxItems = MAX_AUDIO_ITEMS_PER_CHUNK): AudioChunk[] {
  const chunks: AudioChunk[] = [];
  for (let i = 0; i < lane.length; i += maxItems) {
    const items = lane.slice(i, i + maxItems);
    chunks.push({ startSample: i === 0 ? 0 : items[0]!.startSample, endSample: 0, items });
  }
  if (!chunks.length) chunks.push({ startSample: 0, endSample: totalSamples, items: [] });
  chunks.forEach((c, i) => (c.endSample = i + 1 < chunks.length ? chunks[i + 1]!.startSample : totalSamples));
  return chunks;
}

/** atempo factors (each within 0.5..2.0) whose product is `tempo`. */
export function atempoChain(tempo: number): string[] {
  const out: string[] = [];
  let t = tempo;
  while (t > 2 + 1e-9) {
    out.push("atempo=2");
    t /= 2;
  }
  while (t < 0.5 - 1e-9) {
    out.push("atempo=0.5");
    t /= 0.5;
  }
  if (Math.abs(t - 1) > 1e-6) out.push(`atempo=${Number(t.toFixed(6))}`);
  return out;
}

const AFMT = `aresample=${SAMPLE_RATE},aformat=sample_fmts=fltp:sample_rates=${SAMPLE_RATE}:channel_layouts=stereo`;

/** Input window to read for an item (input-level -ss / -t). */
export function audioItemSource(item: AudioItem): { startSec: number; durationSec: number } {
  return {
    startSec: item.srcStartMs / 1000,
    durationSec: (item.lengthSamples / SAMPLE_RATE) * item.tempo + 0.25,
  };
}

/**
 * Graph for one lane chunk. Input k = items[k] opened with audioItemSource(). Gaps are
 * generated silence; the result is exactly (endSample - startSample) samples.
 */
export function buildAudioChunkGraph(chunk: AudioChunk): string {
  const total = chunk.endSample - chunk.startSample;
  const f: string[] = [];
  const seq: string[] = [];
  let cursor = chunk.startSample;
  chunk.items.forEach((item, k) => {
    const gap = item.startSample - cursor;
    if (gap > 0) {
      f.push(`anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=end_sample=${gap}[g${k}]`);
      seq.push(`[g${k}]`);
    }
    const L = Math.min(item.lengthSamples, chunk.endSample - item.startSample);
    const chain = [
      AFMT,
      ...atempoChain(item.tempo),
      `volume=${Number(item.gain.toFixed(6))}`,
      ...(item.fadeInSamples > 0 ? [`afade=t=in:ss=0:ns=${Math.min(item.fadeInSamples, L)}`] : []),
      ...(item.fadeOutSamples > 0
        ? [`afade=t=out:ss=${Math.max(0, L - item.fadeOutSamples)}:ns=${Math.min(item.fadeOutSamples, L)}`]
        : []),
    ];
    // Mix onto an exact-length silence bed: the item is cut/padded to L samples, and a source
    // window that decodes to nothing (seek past the end of the media) becomes silence
    // instead of an empty stream that would break the concat.
    f.push(`anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=end_sample=${L}[b${k}]`);
    f.push(`[${k}:a]${chain.join(",")}[s${k}]`);
    f.push(`[b${k}][s${k}]amix=inputs=2:duration=first:normalize=0[i${k}]`);
    seq.push(`[i${k}]`);
    cursor = item.startSample + L;
  });
  const guard = `apad=whole_len=${total},atrim=end_sample=${total}`;
  if (!seq.length) {
    f.push(`anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=end_sample=${total}[aout]`);
  } else if (seq.length === 1) {
    f.push(`${seq[0]}${guard}[aout]`);
  } else {
    f.push(`${seq.join("")}concat=n=${seq.length}:v=0:a=1,${guard}[aout]`);
  }
  return f.join(";");
}

// ---------------------------------------------------------------------------
// Mix / ducking / loudness
// ---------------------------------------------------------------------------

export const SIDECHAIN = "sidechaincompress=threshold=0.02:ratio=10:attack=15:release=350:makeup=1";
export const DUCK_GAIN = 0.3; // about -10.5 dB, matches the sidechain result
export const DUCK_RAMP_SEC = 0.25;

/**
 * Deterministic ducking: one `volume` filter per (merged) dialogue interval, active only in
 * its window, ramping down to DUCK_GAIN and back with linear ramps.
 */
export function duckingFilters(intervals: Array<[number, number]>, duck = DUCK_GAIN, ramp = DUCK_RAMP_SEC): string[] {
  return mergeIntervals(intervals, 2 * ramp).map(([s, e]) => {
    const a = Math.max(0, s - ramp);
    const b = e + ramp;
    const expr = `1-${(1 - duck).toFixed(3)}*clip(min((t-${sec(a)})/${ramp},(${sec(b)}-t)/${ramp}),0,1)`;
    return `volume=volume=${fv(expr)}:eval=frame:enable=${fv(`between(t,${sec(a)},${sec(b)})`)}`;
  });
}

export interface PremasterInputs {
  dialogue?: number;
  ducked?: number;
  main?: number;
}

/**
 * Premaster graph from bus files: sidechain-duck (or automate) the ducked bus under the
 * dialogue bus, then sum everything with amix normalize=0. Output label [mix].
 */
export function buildPremasterGraph(
  inputs: PremasterInputs,
  totalSamples: number,
  mode: "sidechain" | "automation",
  dialogueIntervals: Array<[number, number]>,
): string {
  const f: string[] = [];
  const sum: string[] = [];
  const guard = `apad=whole_len=${totalSamples},atrim=end_sample=${totalSamples}`;
  if (inputs.dialogue !== undefined && inputs.ducked !== undefined) {
    if (mode === "sidechain") {
      f.push(`[${inputs.dialogue}:a]${AFMT},asplit=2[dkey][dmix]`);
      f.push(`[${inputs.ducked}:a]${AFMT}[dbed]`);
      f.push(`[dbed][dkey]${SIDECHAIN}[ducked]`);
    } else {
      f.push(`[${inputs.dialogue}:a]${AFMT}[dmix]`);
      const auto = duckingFilters(dialogueIntervals);
      f.push(`[${inputs.ducked}:a]${[AFMT, ...auto].join(",")}[ducked]`);
    }
    sum.push("[dmix]", "[ducked]");
  } else {
    if (inputs.dialogue !== undefined) {
      f.push(`[${inputs.dialogue}:a]${AFMT}[dmix]`);
      sum.push("[dmix]");
    }
    if (inputs.ducked !== undefined) {
      f.push(`[${inputs.ducked}:a]${AFMT}[ducked]`);
      sum.push("[ducked]");
    }
  }
  if (inputs.main !== undefined) {
    f.push(`[${inputs.main}:a]${AFMT}[mainbus]`);
    sum.push("[mainbus]");
  }
  if (!sum.length) {
    f.push(`anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=end_sample=${totalSamples}[mix]`);
  } else if (sum.length === 1) {
    f.push(`${sum[0]}${guard}[mix]`);
  } else {
    f.push(`${sum.join("")}amix=inputs=${sum.length}:duration=longest:normalize=0,${guard}[mix]`);
  }
  return f.join(";");
}

/** Mix N equal-length lane files into one bus (input i = lane i). */
export function buildLaneMixGraph(lanes: number, totalSamples: number): string {
  const inputs = Array.from({ length: lanes }, (_, i) => `[${i}:a]`).join("");
  return `${inputs}amix=inputs=${lanes}:duration=longest:normalize=0,apad=whole_len=${totalSamples},atrim=end_sample=${totalSamples}[mix]`;
}

export interface LoudnormStats {
  input_i: number;
  input_tp: number;
  input_lra: number;
  input_thresh: number;
  target_offset: number;
}

/** Parse loudnorm's print_format=json block from ffmpeg stderr. Null if absent/invalid. */
export function parseLoudnormJson(stderr: string): LoudnormStats | null {
  const start = stderr.lastIndexOf("{");
  const end = stderr.indexOf("}", start);
  if (start < 0 || end < 0) return null;
  let raw: Record<string, string>;
  try {
    raw = JSON.parse(stderr.slice(start, end + 1)) as Record<string, string>;
  } catch {
    return null;
  }
  const num = (k: string) => Number.parseFloat(raw[k] ?? "");
  const stats: LoudnormStats = {
    input_i: num("input_i"),
    input_tp: num("input_tp"),
    input_lra: num("input_lra"),
    input_thresh: num("input_thresh"),
    target_offset: num("target_offset"),
  };
  return Object.values(stats).every((v) => !Number.isNaN(v)) ? stats : null;
}

/** True when a measurement is usable for linear normalization (not silence). */
export function loudnormUsable(stats: LoudnormStats | null): stats is LoudnormStats {
  return (
    !!stats &&
    Number.isFinite(stats.input_i) &&
    stats.input_i > -70 &&
    Number.isFinite(stats.input_tp) &&
    Number.isFinite(stats.input_thresh) &&
    Number.isFinite(stats.target_offset)
  );
}

export const TRUE_PEAK_DB = -1.5;

/**
 * loudnorm filter. Without stats: single-pass (dynamic) — used for analysis and previews.
 * With stats: second pass in linear mode (falls back to dynamic inside loudnorm only when
 * the true-peak target can't be met). The LRA target is raised to the measured LRA so the
 * programme's dynamics are kept (max 20 for compatibility with FFmpeg 5.x).
 */
export function loudnormFilter(target: number, stats?: LoudnormStats): string {
  const I = Math.max(-70, Math.min(-5, target));
  const lra = stats ? Math.min(20, Math.max(11, Math.ceil(stats.input_lra))) : 11;
  const base = `loudnorm=I=${I}:TP=${TRUE_PEAK_DB}:LRA=${lra}`;
  if (!stats) return base;
  const c = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)).toFixed(2);
  return (
    `${base}:measured_I=${c(stats.input_i, -99, 0)}:measured_TP=${c(stats.input_tp, -99, 99)}` +
    `:measured_LRA=${c(stats.input_lra, 0, 99)}:measured_thresh=${c(stats.input_thresh, -99, 0)}` +
    `:offset=${c(stats.target_offset, -99, 99)}:linear=true:print_format=summary`
  );
}

// ---------------------------------------------------------------------------
// Encoders
// ---------------------------------------------------------------------------

export type OutputFormat = RenderSettings["format"];

export interface EncoderProfile {
  ext: "mp4" | "webm" | "mov";
  mime: string;
  /** Container for chunk files (must be stream-copy concatenable into the output). */
  chunkExt: string;
  video: string[];
  audio: string[];
  muxer: string[];
}

/** Final-output encoder settings (chunks use `video`, the final mux uses `audio`/`muxer`). */
export function encoderProfile(format: OutputFormat, preview: boolean, rate: FrameRate): EncoderProfile {
  const gop = String(Math.max(1, Math.round(rate.value * 2)));
  if (preview || format === "mp4") {
    return {
      ext: "mp4",
      mime: "video/mp4",
      chunkExt: "mkv",
      video: preview
        ? ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "30", "-pix_fmt", "yuv420p", "-g", gop]
        : ["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-profile:v", "high", "-pix_fmt", "yuv420p", "-g", gop, "-bf", "2"],
      audio: ["-c:a", "aac", "-b:a", preview ? "128k" : "192k", "-ar", String(SAMPLE_RATE), "-ac", "2"],
      muxer: ["-movflags", "+faststart", "-tag:v", "avc1"],
    };
  }
  if (format === "webm") {
    return {
      ext: "webm",
      mime: "video/webm",
      chunkExt: "webm",
      video: ["-c:v", "libvpx-vp9", "-crf", "31", "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "4", "-pix_fmt", "yuv420p", "-g", gop],
      audio: ["-c:a", "libopus", "-b:a", "160k", "-ar", String(SAMPLE_RATE), "-ac", "2"],
      muxer: [],
    };
  }
  return {
    ext: "mov",
    mime: "video/quicktime",
    chunkExt: "mov",
    video: ["-c:v", "prores_ks", "-profile:v", "3", "-vendor", "apl0", "-pix_fmt", "yuv422p10le"],
    audio: ["-c:a", "pcm_s24le", "-ar", String(SAMPLE_RATE), "-ac", "2"],
    muxer: ["-movflags", "+faststart"],
  };
}

/** Intermediate (mezzanine) encoder: high quality, fast, video only. */
export function mezzanineEncoder(preview: boolean): string[] {
  return preview
    ? ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "24", "-pix_fmt", "yuv420p"]
    : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-pix_fmt", "yuv420p"];
}
