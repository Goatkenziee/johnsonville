import "server-only";
/**
 * Subtitle cue extraction and writers: ASS (styled, title-safe margins, for libass burn-in),
 * WebVTT (web players) and SRT (NLEs / social uploads). Pure functions.
 */
import type { Timeline } from "@/lib/timeline/schema";

export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
  speaker?: string;
}

/** Subtitle clips of all non-muted tracks, clamped to [0, totalMs), sorted by time. */
export function collectCues(timeline: Timeline, totalMs: number): Cue[] {
  const cues: Cue[] = [];
  for (const track of timeline.tracks) {
    if (track.muted) continue;
    for (const clip of track.clips) {
      if (clip.type !== "subtitle") continue;
      const text = clip.text.replace(/\r\n?/g, "\n").trim();
      const startMs = Math.max(0, clip.startMs);
      const endMs = Math.min(totalMs, clip.endMs);
      if (!text || endMs <= startMs) continue;
      const speaker = clip.speaker?.trim();
      cues.push({ startMs, endMs, text, ...(speaker ? { speaker } : {}) });
    }
  }
  return cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

function hmsParts(ms: number): { h: number; m: number; s: number; ms: number } {
  const t = Math.max(0, Math.round(ms));
  return {
    h: Math.floor(t / 3_600_000),
    m: Math.floor(t / 60_000) % 60,
    s: Math.floor(t / 1000) % 60,
    ms: t % 1000,
  };
}

/** WebVTT timestamp: HH:MM:SS.mmm */
export function vttTime(ms: number): string {
  const p = hmsParts(ms);
  return `${pad(p.h)}:${pad(p.m)}:${pad(p.s)}.${pad(p.ms, 3)}`;
}

/** SRT timestamp: HH:MM:SS,mmm */
export function srtTime(ms: number): string {
  const p = hmsParts(ms);
  return `${pad(p.h)}:${pad(p.m)}:${pad(p.s)},${pad(p.ms, 3)}`;
}

/** ASS timestamp: H:MM:SS.cc (centiseconds). */
export function assTime(ms: number): string {
  const cs = Math.max(0, Math.round(ms / 10));
  return `${Math.floor(cs / 360_000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
}

function vttEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function buildVtt(cues: Cue[]): string {
  const blocks = cues.map((c, i) => {
    const text = c.text
      .split("\n")
      .map((line) => vttEscape(line))
      .join("\n");
    // Blank lines would terminate the cue early.
    const body = text.replace(/\n{2,}/g, "\n");
    const voiced = c.speaker ? `<v ${vttEscape(c.speaker).replace(/\s+/g, " ")}>${body}</v>` : body;
    return `${i + 1}\n${vttTime(c.startMs)} --> ${vttTime(c.endMs)}\n${voiced}`;
  });
  return `WEBVTT\n\n${blocks.join("\n\n")}${blocks.length ? "\n" : ""}`;
}

export function buildSrt(cues: Cue[]): string {
  return cues
    .map((c, i) => {
      const text = c.text.replace(/\n{2,}/g, "\n");
      const body = c.speaker ? `${c.speaker}: ${text}` : text;
      return `${i + 1}\n${srtTime(c.startMs)} --> ${srtTime(c.endMs)}\n${body}\n`;
    })
    .join("\n");
}

/**
 * Escape plain text for an ASS event: braces open override blocks and backslashes start
 * escapes (\N, \h), so neutralize both; newlines become \N.
 */
export function assText(s: string): string {
  return s
    .replace(/\\/g, "⧵")
    .replace(/[{}]/g, (c) => (c === "{" ? "(" : ")"))
    .replace(/\r?\n/g, "\\N");
}

export interface AssOptions {
  width: number;
  height: number;
  font?: string;
}

/**
 * ASS script sized for the output frame (PlayRes = output size). Bottom-centered dialogue
 * with outline + soft shadow, title-safe side margins and a higher bottom margin on
 * portrait frames (keeps captions clear of mobile player chrome). Speaker names are inline
 * on the same event/layer (separate events would collide in libass).
 */
export function buildAss(cues: Cue[], opts: AssOptions): string {
  const { width: W, height: H } = opts;
  const font = opts.font ?? "DejaVu Sans";
  const base = Math.min(W, H);
  const fontSize = Math.max(14, Math.round(base * 0.058));
  const outline = Math.max(1, Math.round(base / 360));
  const shadow = Math.max(1, Math.round(base / 720));
  const marginLR = Math.round(W * 0.0625);
  const marginV = Math.round(H > W ? H * 0.16 : H * 0.074);
  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "YCbCr Matrix: TV.709",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${font},${fontSize},&H00FFFFFF,&H000000FF,&H00101010,&H8C000000,0,0,0,0,100,100,0,0,1,${outline},${shadow},2,${marginLR},${marginLR},${marginV},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const events = cues.map((c) => {
    const name = c.speaker ? assText(c.speaker).replace(/,/g, " ") : "";
    // Speaker label in warm yellow (&HBBGGRR = #FFD700), then reset to the style.
    const label = c.speaker ? `{\\c&H00D7FF&}${assText(c.speaker)}:{\\r} ` : "";
    return `Dialogue: 0,${assTime(c.startMs)},${assTime(c.endMs)},Default,${name},0,0,0,,${label}${assText(c.text)}`;
  });
  return `${[...header, ...events].join("\n")}\n`;
}
