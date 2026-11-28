import "server-only";
/**
 * HLS live-channel bookkeeping (pure). The channel is an EVENT playlist that only ever
 * grows: episodes are appended as runs of MPEG-TS segments separated by
 * #EXT-X-DISCONTINUITY; #EXT-X-ENDLIST is written only when the stream ends. The playlist
 * is rendered deterministically from a manifest, so re-rendering never changes earlier
 * lines (append-only, as RFC 8216 requires for EVENT playlists).
 */

export interface HlsSegment {
  /** Segment URI relative to the playlist (e.g. "seg_000123.ts"). */
  uri: string;
  /** Duration in seconds (EXTINF). */
  duration: number;
}

export interface StreamEpisodeEntry {
  episodeId: string;
  videoAssetId: string;
  title: string | null;
  /** Global index (= media sequence number) of the episode's first segment. */
  firstSegment: number;
  segmentCount: number;
  durationSec: number;
  /** EXT-X-PROGRAM-DATE-TIME of the first segment (ISO 8601). Monotonic across episodes. */
  programDateTime: string;
  publishedAt: string;
  segments: HlsSegment[];
}

export interface StreamManifest {
  version: 1;
  productionId: string;
  createdAt: string;
  /** EXT-X-TARGETDURATION; fixed for the life of the playlist. */
  targetDuration: number;
  /** Encoding parameters every episode is normalized to (keeps players happy across discontinuities). */
  width: number;
  height: number;
  fps: number;
  /** Next global segment number. */
  nextSegment: number;
  ended: boolean;
  endedAt: string | null;
  episodes: StreamEpisodeEntry[];
}

/** HLS segment duration and the fixed GOP that makes every segment start on a keyframe. */
export const HLS_SEGMENT_SEC = 6;
export const HLS_GOP_SEC = 2;

export function segmentName(n: number): string {
  return `seg_${String(n).padStart(6, "0")}.ts`;
}

const SEGMENT_RE = /^seg_(\d{6,})\.ts$/;

export function segmentNumber(uri: string): number | null {
  const m = SEGMENT_RE.exec(uri);
  return m ? Number(m[1]) : null;
}

/** Files the stream route may serve. */
export function isStreamFileName(name: string): boolean {
  return name === "index.m3u8" || SEGMENT_RE.test(name);
}

/** EXTINF title text: single line, no control characters, bounded. */
export function sanitizeTitle(title: string | null | undefined): string {
  return (title ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export function emptyManifest(productionId: string, format: { width: number; height: number; fps: number }): StreamManifest {
  return {
    version: 1,
    productionId,
    createdAt: new Date().toISOString(),
    targetDuration: HLS_SEGMENT_SEC,
    width: format.width,
    height: format.height,
    fps: format.fps,
    nextSegment: 0,
    ended: false,
    endedAt: null,
    episodes: [],
  };
}

/** Program date-time for the next episode: contiguous with the previous one (monotonic). */
export function nextProgramDateTime(m: StreamManifest, now = new Date()): string {
  const last = m.episodes[m.episodes.length - 1];
  if (!last) return now.toISOString();
  const t = Date.parse(last.programDateTime) + Math.round(last.durationSec * 1000);
  return new Date(Number.isFinite(t) ? t : now.getTime()).toISOString();
}

/** Render the channel playlist from the manifest. */
export function renderEventPlaylist(m: StreamManifest): string {
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-PLAYLIST-TYPE:EVENT",
    `#EXT-X-TARGETDURATION:${m.targetDuration}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-INDEPENDENT-SEGMENTS",
  ];
  m.episodes.forEach((ep, i) => {
    if (i > 0) lines.push("#EXT-X-DISCONTINUITY");
    lines.push(`#EXT-X-PROGRAM-DATE-TIME:${ep.programDateTime}`);
    const title = sanitizeTitle(ep.title);
    for (const seg of ep.segments) {
      lines.push(`#EXTINF:${seg.duration.toFixed(6)},${title}`, seg.uri);
    }
  });
  if (m.ended) lines.push("#EXT-X-ENDLIST");
  return `${lines.join("\n")}\n`;
}

export interface ParsedPlaylistSegment extends HlsSegment {
  /** Preceded by #EXT-X-DISCONTINUITY. */
  discontinuity: boolean;
  programDateTime: string | null;
  title: string;
}

export interface ParsedPlaylist {
  version: number | null;
  playlistType: string | null;
  targetDuration: number | null;
  mediaSequence: number;
  ended: boolean;
  segments: ParsedPlaylistSegment[];
}

/** Parse a media playlist (VOD or EVENT). Unknown tags and comments are ignored. */
export function parseMediaPlaylist(text: string): ParsedPlaylist {
  const out: ParsedPlaylist = {
    version: null,
    playlistType: null,
    targetDuration: null,
    mediaSequence: 0,
    ended: false,
    segments: [],
  };
  let pending: { duration: number; title: string } | null = null;
  let discontinuity = false;
  let pdt: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      const [tag, ...rest] = line.split(":");
      const value = rest.join(":");
      switch (tag) {
        case "#EXT-X-VERSION":
          out.version = Number(value) || null;
          break;
        case "#EXT-X-PLAYLIST-TYPE":
          out.playlistType = value;
          break;
        case "#EXT-X-TARGETDURATION":
          out.targetDuration = Number(value) || null;
          break;
        case "#EXT-X-MEDIA-SEQUENCE":
          out.mediaSequence = Number(value) || 0;
          break;
        case "#EXT-X-ENDLIST":
          out.ended = true;
          break;
        case "#EXT-X-DISCONTINUITY":
          discontinuity = true;
          break;
        case "#EXT-X-PROGRAM-DATE-TIME":
          pdt = value;
          break;
        case "#EXTINF": {
          const comma = value.indexOf(",");
          const duration = Number.parseFloat(comma >= 0 ? value.slice(0, comma) : value);
          pending = { duration: Number.isFinite(duration) ? duration : 0, title: comma >= 0 ? value.slice(comma + 1) : "" };
          break;
        }
        default:
          break;
      }
      continue;
    }
    if (pending) {
      out.segments.push({ uri: line, duration: pending.duration, title: pending.title, discontinuity, programDateTime: pdt });
      pending = null;
      discontinuity = false;
      pdt = null;
    }
  }
  return out;
}

/**
 * Rebuild a manifest from an existing channel playlist (used when the manifest is missing,
 * e.g. after manual cleanup). Episodes are split at discontinuities; their ids are unknown.
 */
export function manifestFromPlaylist(
  productionId: string,
  text: string,
  format: { width: number; height: number; fps: number },
): StreamManifest {
  const parsed = parseMediaPlaylist(text);
  const m = emptyManifest(productionId, format);
  m.targetDuration = parsed.targetDuration ?? HLS_SEGMENT_SEC;
  m.ended = parsed.ended;
  m.endedAt = parsed.ended ? new Date().toISOString() : null;
  let current: StreamEpisodeEntry | null = null;
  let maxSeg = -1;
  for (let i = 0; i < parsed.segments.length; i++) {
    const seg = parsed.segments[i]!;
    if (!current || seg.discontinuity) {
      const entry: StreamEpisodeEntry = {
        episodeId: `recovered_${m.episodes.length}`,
        videoAssetId: "",
        title: seg.title || null,
        firstSegment: parsed.mediaSequence + i,
        segmentCount: 0,
        durationSec: 0,
        programDateTime: seg.programDateTime ?? nextProgramDateTime(m),
        publishedAt: new Date().toISOString(),
        segments: [],
      };
      m.episodes.push(entry);
      current = entry;
    }
    current.segments.push({ uri: seg.uri, duration: seg.duration });
    current.segmentCount++;
    current.durationSec += seg.duration;
    const n = segmentNumber(seg.uri);
    if (n !== null && n > maxSeg) maxSeg = n;
  }
  m.nextSegment = Math.max(maxSeg + 1, parsed.mediaSequence + parsed.segments.length);
  return m;
}
