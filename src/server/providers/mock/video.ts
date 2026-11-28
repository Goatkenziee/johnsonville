import "server-only";
/**
 * Mock video rendering with FFmpeg. Every clip is H.264 / yuv420p + AAC stereo 48 kHz
 * (silent unless audio was requested or supplied), 24 fps, exact duration, letterboxed
 * with a caption, slate and running timecode so mock footage is recognizable.
 */
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { extractFrameToFile, probeFile, runFfmpeg, type ProbeResult } from "@/server/media";
import { motionPlan, type MotionKind } from "./motion";
import { fileExists, wrapText } from "./util";

export const FPS = 24;

const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

let fontCache: string | null | undefined;

/** A font file usable by drawtext (null => rely on fontconfig's default "Sans"). */
async function fontFile(): Promise<string | null> {
  if (fontCache !== undefined) return fontCache;
  const candidates = [
    "/usr/share/fonts/opentype/inter/Inter-Regular.otf",
    "/usr/share/fonts/truetype/inter/Inter-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/TTF/DejaVuSans.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/noto/NotoSans-Regular.ttf",
    "/Library/Fonts/Arial.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
  ];
  for (const c of candidates) {
    // Only paths that need no filtergraph escaping.
    if (/^[\w/.-]+$/.test(c) && (await fileExists(c))) {
      fontCache = c;
      return c;
    }
  }
  fontCache = null;
  return null;
}

export interface Overlay {
  /** Caption in the bottom bar (usually the prompt). */
  text: string;
  /** Slate line in the top bar ("MOCK RENDER · MODEL"). */
  slate: string;
  /** Draw the audio waveform in the top bar (audio-driven tasks). */
  waveform?: boolean;
}

export function barHeight(height: number): number {
  return Math.max(18, Math.round(height * 0.075));
}

/**
 * Letterbox bars + caption + slate + timecode. Text goes through files in `dir` (ffmpeg
 * runs with cwd=dir) so prompts never need filtergraph escaping.
 */
async function overlayChain(dir: string, width: number, height: number, overlay: Overlay): Promise<string> {
  const bar = barHeight(height);
  const fontSize = Math.max(10, Math.round(bar * 0.34));
  const lines = wrapText(overlay.text || " ", Math.floor((width * 0.88) / (fontSize * 0.52)), 2);
  await fs.writeFile(path.join(dir, "caption.txt"), lines.join("\n"));
  await fs.writeFile(path.join(dir, "slate.txt"), overlay.slate.toUpperCase());
  const font = await fontFile();
  const ff = font ? `:fontfile=${font}` : "";
  const slateSize = Math.max(8, Math.round(bar * 0.26));
  return [
    `drawbox=x=0:y=0:w=iw:h=${bar}:color=black:t=fill`,
    `drawbox=x=0:y=ih-${bar}:w=iw:h=${bar}:color=black:t=fill`,
    `drawtext=textfile=caption.txt:expansion=none${ff}:fontsize=${fontSize}:fontcolor=white@0.92:line_spacing=${Math.round(fontSize * 0.2)}:text_align=C:x=(w-text_w)/2:y=h-${bar}/2-text_h/2`,
    `drawtext=textfile=slate.txt:expansion=none${ff}:fontsize=${slateSize}:fontcolor=white@0.6:x=${Math.round(bar * 0.4)}:y=(${bar}-text_h)/2`,
    overlay.waveform ? null : `drawtext=text='%{pts\\:hms}'${ff}:fontsize=${slateSize}:fontcolor=white@0.6:x=w-text_w-${Math.round(bar * 0.4)}:y=(${bar}-text_h)/2`,
  ]
    .filter(Boolean)
    .join(",");
}

function encodeArgs(durationSec: number, height: number): string[] {
  return [
    "-c:v",
    "libx264",
    "-preset",
    height > 1080 ? "ultrafast" : "veryfast",
    "-crf",
    "23",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(FPS),
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    "-t",
    durationSec.toFixed(3),
  ];
}

/**
 * Run an ffmpeg graph that ends in `[v0]` (+ audio label). Overlays are appended as
 * `[v0]...[vout]`; if drawtext is unavailable (no fonts), retry without text.
 */
async function runWithOverlay(args: {
  dir: string;
  inputs: string[];
  graph: string;
  audioLabel: string;
  overlay: Overlay | null;
  width: number;
  height: number;
  durationSec: number;
  outPath: string;
  signal?: AbortSignal;
}): Promise<void> {
  const attempt = async (overlay: Overlay | null) => {
    let graph = args.graph;
    let audio = args.audioLabel;
    if (overlay) {
      const chain = await overlayChain(args.dir, args.width, args.height, overlay);
      if (overlay.waveform) {
        const bar = barHeight(args.height);
        const ww = even(args.width * 0.22);
        const wh = even(bar * 0.7);
        graph += `;${audio}asplit=2[aw][ax];[aw]showwaves=s=${ww}x${wh}:mode=cline:colors=white:rate=${FPS},format=rgba,colorchannelmixer=aa=0.75[wv];[v0]${chain}[vt];[vt][wv]overlay=x=W-w-${Math.round(bar * 0.4)}:y=(${bar}-h)/2:eof_action=pass[vout]`;
        audio = "[ax]";
      } else {
        graph += `;[v0]${chain}[vout]`;
      }
    } else {
      graph += ";[v0]null[vout]";
    }
    await runFfmpeg([...args.inputs, "-filter_complex", graph, "-map", "[vout]", "-map", audio, ...encodeArgs(args.durationSec, args.height), args.outPath], {
      cwd: args.dir,
      signal: args.signal,
      durationMs: args.durationSec * 1000,
    });
  };
  try {
    await attempt(args.overlay);
  } catch (err) {
    if (!args.overlay || args.signal?.aborted) throw err;
    console.warn("[mock] overlay render failed, retrying without text overlays:", err instanceof Error ? err.message.split("\n")[0] : err);
    await attempt(null);
  }
}

/** Audio input args + graph segment producing `[aout]` of exactly `durationSec`. */
function audioSource(index: number, audioPath: string | null | undefined, durationSec: number): { inputs: string[]; graph: string } {
  if (audioPath) {
    return {
      inputs: ["-i", audioPath],
      graph: `[${index}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${durationSec.toFixed(3)},asetpts=N/SR/TB[aout]`,
    };
  }
  return {
    inputs: ["-f", "lavfi", "-t", durationSec.toFixed(3), "-i", "anullsrc=r=48000:cl=stereo"],
    graph: `[${index}:a]anull[aout]`,
  };
}

const prepStill = (index: number, w: number, h: number) =>
  `[${index}:v]scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h},setsar=1`;

export interface AnimateOptions {
  dir: string;
  start: string;
  end?: string | null;
  width: number;
  height: number;
  durationSec: number;
  motion: MotionKind;
  /** Motion intensity multiplier (lipsync / avatar use a subtle move). */
  intensity?: number;
  seed: number;
  overlay: Overlay | null;
  audioPath?: string | null;
  outPath: string;
  signal?: AbortSignal;
}

/** Animate a still (optionally cross-fading into an end frame) into an MP4 clip. */
export async function animateStill(o: AnimateOptions): Promise<{ durationSec: number }> {
  const frames = Math.max(2, Math.round(o.durationSec * FPS));
  const duration = frames / FPS;
  // Oversample the still so zoompan's integer crop steps stay sub-pixel in the output.
  const sw = even(o.width * 1.5);
  const sh = even(o.height * 1.5);
  const inputs = ["-i", o.start];
  const parts: string[] = [];
  if (o.end) {
    inputs.push("-i", o.end);
    const offset = Math.round(frames * 0.3);
    const fade = Math.round(frames * 0.45);
    const plan = motionPlan(o.motion, { frames: offset + fade, width: o.width, height: o.height, fps: FPS, seed: o.seed, intensity: o.intensity });
    const settleFrames = frames - offset;
    const P = `(on/${Math.max(1, settleFrames - 1)})`;
    parts.push(`${prepStill(0, sw, sh)},${plan.zoompan}${plan.post ? `,${plan.post}` : ""},format=yuv420p,setsar=1[va]`);
    // The end frame settles to exactly the supplied image on the last frame.
    parts.push(
      `${prepStill(1, sw, sh)},zoompan=z='1.06-0.06*${P}*${P}*(3-2*${P})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${settleFrames}:s=${o.width}x${o.height}:fps=${FPS},format=yuv420p,setsar=1[vb]`,
    );
    parts.push(`[va][vb]xfade=transition=fade:duration=${(fade / FPS).toFixed(4)}:offset=${(offset / FPS).toFixed(4)}[v0]`);
  } else {
    const plan = motionPlan(o.motion, { frames, width: o.width, height: o.height, fps: FPS, seed: o.seed, intensity: o.intensity });
    parts.push(`${prepStill(0, sw, sh)},${plan.zoompan}${plan.post ? `,${plan.post}` : ""},format=yuv420p,setsar=1[v0]`);
  }
  const audio = audioSource(inputs.length / 2, o.audioPath, duration);
  inputs.push(...audio.inputs);
  parts.push(audio.graph);
  await runWithOverlay({
    dir: o.dir,
    inputs,
    graph: parts.join(";"),
    audioLabel: "[aout]",
    overlay: o.overlay,
    width: o.width,
    height: o.height,
    durationSec: duration,
    outPath: o.outPath,
    signal: o.signal,
  });
  return { durationSec: duration };
}

const normalizeVideo = (index: number, w: number, h: number) =>
  `[${index}:v]scale=${w}:${h}:force_original_aspect_ratio=increase:flags=bicubic,crop=${w}:${h},setsar=1,fps=${FPS},format=yuv420p`;

/** Source audio when the video has some, else silence / a supplied bed. */
function videoAudio(index: number, probe: ProbeResult, durationSec: number, bedPath?: string | null): { inputs: string[]; graph: string } {
  if (bedPath) return audioSource(index, bedPath, durationSec);
  if (probe.hasAudio) {
    return {
      inputs: [],
      graph: `[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${durationSec.toFixed(3)},asetpts=N/SR/TB[aout]`,
    };
  }
  return audioSource(index, null, durationSec);
}

export interface VideoInputOptions {
  dir: string;
  source: string;
  width: number;
  height: number;
  overlay: Overlay | null;
  outPath: string;
  signal?: AbortSignal;
}

/** Restyle (video-to-video): colour grade + vignette tinted by the prompt. */
export async function restyleVideo(o: VideoInputOptions & { durationSec: number; hue: number; bedPath?: string | null }): Promise<{ durationSec: number }> {
  const probe = await probeFile(o.source);
  const duration = Math.max(0.5, Math.min(o.durationSec, (probe.durationMs ?? o.durationSec * 1000) / 1000));
  const inputs = ["-i", o.source];
  const audio = videoAudio(1, probe, duration, o.bedPath);
  inputs.push(...audio.inputs);
  const graph = [
    `${normalizeVideo(0, o.width, o.height)},hue=h=${o.hue.toFixed(1)}:s=1.25,eq=contrast=1.12:saturation=1.15:gamma=0.96,vignette=PI/5[v0]`,
    audio.graph,
  ].join(";");
  await runWithOverlay({ ...o, inputs, graph, audioLabel: "[aout]", durationSec: duration });
  return { durationSec: duration };
}

/** Extend: the source clip followed by a continuation animated from its last frame. */
export async function extendVideo(o: VideoInputOptions & { extendSec: number; motion: MotionKind; seed: number; bedPath?: string | null }): Promise<{ durationSec: number }> {
  const probe = await probeFile(o.source);
  const srcDuration = Math.max(0.1, (probe.durationMs ?? 0) / 1000);
  const lastFrame = path.join(o.dir, "last.png");
  await extractFrameToFile(o.source, "last", lastFrame);
  const contPath = path.join(o.dir, "continuation.mp4");
  const cont = await animateStill({
    dir: o.dir,
    start: lastFrame,
    width: o.width,
    height: o.height,
    durationSec: o.extendSec,
    motion: o.motion,
    seed: o.seed,
    overlay: o.overlay,
    audioPath: o.bedPath,
    outPath: contPath,
    signal: o.signal,
  });
  const total = srcDuration + cont.durationSec;
  const inputs = ["-i", o.source, "-i", contPath];
  const srcAudio = probe.hasAudio
    ? `[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${srcDuration.toFixed(3)},asetpts=N/SR/TB[a0]`
    : `anullsrc=r=48000:cl=stereo,atrim=0:${srcDuration.toFixed(3)}[a0]`;
  const graph = [
    `${normalizeVideo(0, o.width, o.height)},trim=0:${srcDuration.toFixed(3)},setpts=PTS-STARTPTS[v0a]`,
    srcAudio,
    `${normalizeVideo(1, o.width, o.height)},setpts=PTS-STARTPTS[v1]`,
    `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a1]`,
    `[v0a][a0][v1][a1]concat=n=2:v=1:a=1[vout][aout]`,
  ].join(";");
  await runFfmpeg([...inputs, "-filter_complex", graph, "-map", "[vout]", "-map", "[aout]", ...encodeArgs(total, o.height), o.outPath], {
    cwd: o.dir,
    signal: o.signal,
    durationMs: total * 1000,
  });
  return { durationSec: total };
}

/** Upscale: lanczos resize + light sharpening, audio passed through. */
export async function upscaleVideo(o: Omit<VideoInputOptions, "overlay">): Promise<{ durationSec: number }> {
  const probe = await probeFile(o.source);
  const duration = Math.max(0.1, (probe.durationMs ?? 0) / 1000);
  const inputs = ["-i", o.source];
  const audio = videoAudio(1, probe, duration);
  inputs.push(...audio.inputs);
  const graph = [`[0:v]scale=${o.width}:${o.height}:flags=lanczos,unsharp=5:5:0.7:5:5:0,setsar=1,fps=${FPS},format=yuv420p[vout]`, audio.graph].join(";");
  await runFfmpeg([...inputs, "-filter_complex", graph, "-map", "[vout]", "-map", "[aout]", ...encodeArgs(duration, o.height), o.outPath], {
    cwd: o.dir,
    signal: o.signal,
    durationMs: duration * 1000,
  });
  return { durationSec: duration };
}

/** Lip-sync a video: loop / trim it to the audio, subtle push-in, audio muxed in. */
export async function lipsyncVideo(o: VideoInputOptions & { audioPath: string; durationSec: number }): Promise<{ durationSec: number }> {
  const frames = Math.max(2, Math.round(o.durationSec * FPS));
  const duration = frames / FPS;
  const inputs = ["-stream_loop", "-1", "-i", o.source];
  const audio = audioSource(1, o.audioPath, duration);
  inputs.push(...audio.inputs);
  const P = `(on/${frames - 1})`;
  const graph = [
    `${normalizeVideo(0, even(o.width * 1.25), even(o.height * 1.25))},trim=end_frame=${frames},zoompan=z='1+0.05*${P}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${o.width}x${o.height}:fps=${FPS},format=yuv420p[v0]`,
    audio.graph,
  ].join(";");
  await runWithOverlay({ ...o, overlay: o.overlay ? { ...o.overlay, waveform: true } : null, inputs, graph, audioLabel: "[aout]", durationSec: duration });
  return { durationSec: duration };
}

/** Motion transfer: the character still animated with a handheld move + the driving clip as PiP. */
export async function motionTransferVideo(o: VideoInputOptions & { image: string; durationSec: number; seed: number }): Promise<{ durationSec: number }> {
  const base = path.join(o.dir, "base.mp4");
  const anim = await animateStill({
    dir: o.dir,
    start: o.image,
    width: o.width,
    height: o.height,
    durationSec: o.durationSec,
    motion: "handheld",
    intensity: 1.4,
    seed: o.seed,
    overlay: null,
    outPath: base,
    signal: o.signal,
  });
  const probe = await probeFile(o.source);
  const pipW = even(o.width * 0.26);
  const bar = barHeight(o.height);
  const inputs = ["-i", base, "-stream_loop", "-1", "-i", o.source];
  const graph = [
    `[1:v]scale=${pipW}:-2,setsar=1,fps=${FPS},format=yuv420p,pad=iw+6:ih+6:3:3:color=white@0.85[pip]`,
    `[0:v][pip]overlay=x=W-w-${Math.round(bar * 0.5)}:y=H-h-${bar + Math.round(bar * 0.3)}:shortest=1,format=yuv420p[v0]`,
    probe.hasAudio
      ? `[1:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${anim.durationSec.toFixed(3)},asetpts=N/SR/TB[aout]`
      : `[0:a]anull[aout]`,
  ].join(";");
  await runWithOverlay({ ...o, inputs, graph, audioLabel: "[aout]", durationSec: anim.durationSec });
  return anim;
}

/** Face swap on video: the face image in a feathered oval over the upper-centre region. */
export async function faceSwapVideo(o: VideoInputOptions & { face: string; durationSec: number }): Promise<{ durationSec: number }> {
  const probe = await probeFile(o.source);
  const duration = Math.max(0.1, Math.min(o.durationSec, (probe.durationMs ?? 0) / 1000 || o.durationSec));
  const fh = even(Math.min(o.width, o.height) * 0.34);
  const fw = even(fh * 0.78);
  const facePng = path.join(o.dir, "face.png");
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fw}" height="${fh}"><defs><radialGradient id="m" cx="0.5" cy="0.5" r="0.5"><stop offset="0.62" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><rect width="${fw}" height="${fh}" fill="url(#m)"/></svg>`,
  );
  await sharp(o.face).rotate().resize(fw, fh, { fit: "cover", position: "attention" }).ensureAlpha().composite([{ input: mask, blend: "dest-in" }]).png().toFile(facePng);
  const inputs = ["-i", o.source, "-loop", "1", "-i", facePng];
  const audio = videoAudio(2, probe, duration);
  inputs.push(...audio.inputs);
  const graph = [
    `${normalizeVideo(0, o.width, o.height)}[base]`,
    `[1:v]format=rgba,fade=t=in:st=0:d=0.4:alpha=1[face]`,
    `[base][face]overlay=x=(W-w)/2:y=H*0.12:shortest=1,format=yuv420p[v0]`,
    audio.graph,
  ].join(";");
  await runWithOverlay({ ...o, inputs, graph, audioLabel: "[aout]", durationSec: duration });
  return { durationSec: duration };
}
