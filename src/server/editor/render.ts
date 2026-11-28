import "server-only";
/**
 * Timeline renderer (FFmpeg). Staged so long timelines (100+ clips) never build giant
 * filter graphs:
 *
 *   1. mezzanines  every visible clip piece -> exact-frame-count CFR file (trim, speed,
 *                  cover/contain fit, grade, Ken Burns for stills, freeze-frame padding)
 *   2. chunks      <= 24 parts per graph: concat (cuts) / xfade (transitions), drawtext
 *                  titles and libass subtitle burn-in in absolute timeline time, encoded
 *                  with the final codec
 *   3. audio       per bus (dialogue / ducked / main): lanes of non-overlapping items,
 *                  <= 24 items per graph, sample-exact; premaster with sidechain ducking
 *                  (volume-automation fallback); two-pass loudnorm (single pass in preview)
 *   4. mux         concat demuxer stream-copy of the chunks + the audio master
 *                  (+faststart for MP4/MOV)
 *   5. assets      output video (+ WebVTT/SRT sidecars) stored as assets
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pLimit from "p-limit";
import { newId } from "@/lib/ids";
import {
  renderSettingsSchema,
  timelineDurationMs,
  timelineSchema,
  type RenderSettings,
  type TextClip,
  type Timeline,
} from "@/lib/timeline/schema";
import { assetLocalFile, createAssetFromBuffer, createAssetFromFile, getAssets } from "@/server/assets";
import type { AssetRow } from "@/server/db/schema";
import { env } from "@/server/env";
import { probeFile, runFfmpeg, type ProbeResult } from "@/server/media";
import { canUseAsset, RenderInputError } from "./access";
import { extractLastVideoFrame, ffmpegCapture } from "./ffmpeg";
import * as G from "./graph";
import { renderFonts, resolveLook } from "./resources";
import { buildAss, buildSrt, buildVtt, collectCues } from "./subtitles";

export interface RenderOutput {
  outputAssetId: string;
  subtitleAssetId: string | null;
  durationMs: number;
}

export interface RenderArgs {
  userId: string;
  timeline: Timeline;
  settings: RenderSettings;
  productionId?: string;
  episodeId?: string;
  title?: string;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Bookkeeping only (stored in the output asset's metadata). */
  renderId?: string;
  timelineId?: string;
}

export interface RenderInternalOptions {
  maxPartsPerChunk?: number;
  maxAudioItemsPerChunk?: number;
  /** Keep the scratch directory (debugging). */
  keepWorkDir?: boolean;
  log?: (message: string) => void;
}

interface Source {
  asset: AssetRow;
  path: string;
  cleanup: () => Promise<void>;
  probe: ProbeResult;
}

const STALE_WORKDIR_MS = 12 * 3600_000;

/** Scratch root for renders and HLS packaging (inside DATA_DIR: large volume in deployments). */
export function scratchRoot(): string {
  return path.resolve(env.DATA_DIR, "tmp");
}

/** Remove scratch directories left behind by crashed renders. Best effort. */
export async function sweepStaleScratch(now = Date.now()): Promise<void> {
  const root = scratchRoot();
  let entries: string[];
  try {
    entries = await fs.readdir(root);
  } catch {
    return;
  }
  await Promise.all(
    entries
      .filter((name) => /^(render|hls)-/.test(name))
      .map(async (name) => {
        const dir = path.join(root, name);
        try {
          const st = await fs.stat(dir);
          if (now - st.mtimeMs > STALE_WORKDIR_MS) await fs.rm(dir, { recursive: true, force: true });
        } catch {
          /* raced with another sweeper */
        }
      }),
  );
}

/** Weighted, monotonic progress across all ffmpeg runs of a render. */
class ProgressTracker {
  private weights = new Map<string, number>();
  private fractions = new Map<string, number>();
  private total = 0;
  private last = 0;
  constructor(private readonly cb?: (fraction: number) => void) {}
  plan(key: string, weight: number) {
    const w = Math.max(0.0001, weight);
    this.weights.set(key, w);
    this.total += w;
  }
  update(key: string, fraction: number) {
    if (!this.weights.has(key)) return;
    this.fractions.set(key, Math.max(this.fractions.get(key) ?? 0, Math.min(1, fraction)));
    let done = 0;
    for (const [k, w] of this.weights) done += w * (this.fractions.get(k) ?? 0);
    const f = Math.min(0.999, done / this.total);
    if (f > this.last) {
      this.last = f;
      this.cb?.(f);
    }
  }
  finish() {
    this.cb?.(1);
  }
}

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("Render canceled");
}

/**
 * Concurrent ffmpeg runs per render. A render job already holds a "heavy" worker slot
 * (RENDER_CONCURRENCY), so modest parallelism inside it mostly hides process start-up and
 * single-threaded filter stages without oversubscribing the machine.
 */
function encodeConcurrency(): number {
  const cpus = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
  return Math.max(1, Math.min(4, Math.floor(cpus / 2)));
}

/**
 * Run tasks with bounded concurrency, fail fast: the first error aborts the siblings (their
 * ffmpeg processes are killed) and is rethrown once everything has settled.
 */
async function runParallel<T>(
  items: T[],
  concurrency: number,
  signal: AbortSignal | undefined,
  task: (item: T, signal: AbortSignal) => Promise<void>,
): Promise<void> {
  checkAborted(signal);
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort(signal?.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  const limit = pLimit(Math.max(1, concurrency));
  let failure: unknown = null;
  try {
    await Promise.all(
      items.map((item) =>
        limit(async () => {
          if (ctrl.signal.aborted) return;
          try {
            await task(item, ctrl.signal);
          } catch (err) {
            if (failure === null) {
              failure = err;
              ctrl.abort(err);
            }
          }
        }),
      ),
    );
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
  checkAborted(signal);
  if (failure !== null) throw failure;
}

function stageError(stage: string, err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof RenderInputError) return err;
  // runFfmpeg / ffmpegCapture reject with exactly this when their signal fires.
  if (message === "ffmpeg aborted" || message === "Render canceled") return new Error("Render canceled");
  return new Error(`Render failed while ${stage}: ${message}`);
}

/** Collect the asset rows for a timeline and verify the user may use them. */
async function loadSources(timeline: Timeline, userId: string): Promise<Map<string, Source>> {
  const ids = new Set<string>();
  for (const track of timeline.tracks) {
    for (const c of track.clips) {
      // Pictures render even on muted tracks; audio clips on muted tracks are never read.
      if (c.type === "video" || c.type === "image" || (c.type === "audio" && !track.muted)) ids.add(c.assetId);
    }
  }
  const rows = await getAssets([...ids]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const missing = [...ids].filter((id) => !byId.has(id) || !canUseAsset(byId.get(id)!, userId));
  if (missing.length) {
    throw new RenderInputError(
      `The timeline references media that was deleted or isn't accessible: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? "…" : ""}`,
    );
  }
  const sources = new Map<string, Source>();
  const limit = pLimit(6);
  const settled = await Promise.allSettled(
    rows.map((asset) =>
      limit(async () => {
        const local = await assetLocalFile(asset);
        let probe: ProbeResult;
        try {
          probe = await probeFile(local.path);
        } catch (err) {
          await local.cleanup().catch(() => {});
          throw new RenderInputError(
            `Couldn't read media for asset ${asset.id}: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`,
          );
        }
        sources.set(asset.id, { asset, path: local.path, cleanup: local.cleanup, probe });
      }),
    ),
  );
  const failed = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) {
    await Promise.all([...sources.values()].map((s) => s.cleanup().catch(() => {})));
    throw failed.reason;
  }
  return sources;
}

async function hasVideoFrames(file: string): Promise<boolean> {
  try {
    const p = await probeFile(file);
    return p.hasVideo && (p.durationMs ?? 0) > 0;
  } catch {
    return false;
  }
}

function textClipsOf(timeline: Timeline): TextClip[] {
  const out: TextClip[] = [];
  for (const track of timeline.tracks) {
    if (track.muted) continue;
    for (const c of track.clips) if (c.type === "text") out.push(c);
  }
  return out;
}

/** Render a timeline to a video asset (+ subtitle sidecars). See module docs. */
export async function renderTimelineInternal(args: RenderArgs, opts: RenderInternalOptions = {}): Promise<RenderOutput> {
  const log = opts.log ?? (() => {});
  const timeline = timelineSchema.parse(args.timeline);
  const settings = renderSettingsSchema.parse(args.settings ?? {});
  const { signal } = args;
  const preview = settings.preview;
  const rate = G.frameRate(timeline.fps);
  const { width, height } = G.outputSize(timeline, settings.resolution, preview);
  const durationMs = timelineDurationMs(timeline);
  if (!(durationMs > 0)) throw new RenderInputError("The timeline is empty: add at least one clip before rendering.");
  const limitError = G.timelineLimitError(timeline, durationMs);
  if (limitError) throw new RenderInputError(limitError);
  const totalFrames = G.timelineTotalFrames(durationMs, rate);
  const totalMs = G.frameToMs(totalFrames, rate);
  const background = G.ffColor(timeline.background);
  const profile = G.encoderProfile(settings.format, preview, rate);
  const title = (args.title ?? "").trim() || "Render";

  await sweepStaleScratch();
  const sources = await loadSources(timeline, args.userId);
  const work = path.join(scratchRoot(), `render-${newId("r")}`);
  const progress = new ProgressTracker(args.onProgress);

  try {
    await fs.mkdir(work, { recursive: true });
    // ---------------------------------------------------------------- plan
    const pieces = G.planVisual(timeline, rate, totalFrames);
    const chunks = G.planChunks(pieces, opts.maxPartsPerChunk ?? G.MAX_PARTS_PER_CHUNK);
    const audio = G.planAudio(timeline, rate, totalFrames, pieces, (id) => sources.get(id)?.probe.hasAudio ?? false);
    const cues = collectCues(timeline, totalMs);
    const fonts = renderFonts();
    const layouts = textClipsOf(timeline)
      .map((c) => G.layoutTextClip(c, width, height))
      .filter((l): l is G.TextLayout => l !== null);
    const normalizeCtx: G.NormalizeContext = {
      rate,
      width,
      height,
      background,
      grade: { look: resolveLook },
      zoompanScale: preview ? 2 : 3,
    };

    const clipPieces = pieces.filter((p): p is G.ClipPiece => p.kind === "clip");
    for (const p of clipPieces) progress.plan(`mezz:${p.index}`, G.pieceRenderFrames(p));
    for (const c of chunks) progress.plan(`chunk:${c.index}`, G.chunkFrames(c) * 1.3);
    const busItems = new Map<G.AudioBus, G.AudioItem[]>();
    for (const item of audio.items) {
      const list = busItems.get(item.bus);
      if (list) list.push(item);
      else busItems.set(item.bus, [item]);
    }
    progress.plan("audio", Math.max(1, totalFrames * 0.15 * Math.max(1, busItems.size)));
    progress.plan("loudnorm", totalFrames * (preview ? 0.05 : 0.12));
    progress.plan("mux", totalFrames * 0.08);
    progress.plan("store", totalFrames * 0.04);
    log(
      `plan: ${width}x${height}@${rate.expr}, ${totalFrames} frames, ${pieces.length} pieces, ${chunks.length} chunks, ${audio.items.length} audio items, ${cues.length} cues, ${layouts.length} titles`,
    );

    // ---------------------------------------------------------------- 1. mezzanines
    const mezzanine = new Map<number, string>();
    const frameMs = G.frameToMs(1, rate);
    await runParallel(clipPieces, encodeConcurrency(), signal, async (piece, taskSignal) => {
      const src = sources.get(piece.clip.assetId)!;
      const frames = G.pieceRenderFrames(piece);
      const out = path.join(work, `piece_${piece.index}.mkv`);
      const what = `preparing clip "${piece.clip.label ?? piece.clip.id}"`;
      const encode = async (inputArgs: string[], filter: string) => {
        let reported = 0;
        await runFfmpeg(
          [...inputArgs, "-filter_complex", filter, "-map", "[v]", "-an", "-sn", "-frames:v", String(frames), ...G.mezzanineEncoder(preview), out],
          {
            signal: taskSignal,
            cwd: work,
            durationMs: G.frameToMs(frames, rate),
            onProgress: (f) => {
              reported = Math.max(reported, f);
              progress.update(`mezz:${piece.index}`, f);
            },
          },
        );
        // ffmpeg exits 0 with an empty file when the input window decodes to nothing; it
        // reports no output time then, so only that case pays for a probe.
        if (reported === 0 && !(await hasVideoFrames(out))) throw new Error("decoded no video frames");
      };
      // Hold the source's last frame for the whole piece.
      const freeze = async () => {
        const still = path.join(work, `still_${piece.index}.png`);
        await extractLastVideoFrame(src.path, still, taskSignal);
        await encode(["-i", still], G.imagePieceFilter(piece, frames, normalizeCtx, "none"));
      };
      try {
        if (src.probe.kind === "video" && src.probe.hasVideo && G.isVideoPiece(piece)) {
          const win = G.videoPieceSource(piece, frames, rate);
          const srcDur = src.probe.durationMs ?? Number.POSITIVE_INFINITY;
          if (win.startMs >= srcDur - frameMs * piece.clip.speed) {
            await freeze(); // the trim starts past the end of the media
          } else {
            const inputArgs = ["-ss", G.sec(Math.max(0, win.startMs) / 1000), "-t", G.sec(win.durationMs / 1000 + 1), "-i", src.path];
            try {
              await encode(inputArgs, G.videoPieceFilter(piece, frames, normalizeCtx));
            } catch (err) {
              if (taskSignal.aborted) throw err;
              // Typically the video stream ends before the container (longer audio), so the
              // window decodes to nothing: degrade to a held frame instead of failing.
              log(`clip ${piece.clip.id}: decode failed, holding last frame (${err instanceof Error ? err.message.split("\n")[0] : err})`);
              await freeze();
            }
          }
        } else if (src.probe.kind === "image" || (src.probe.kind === "video" && src.probe.hasVideo)) {
          // Image clip (a video asset contributes its first frame), or a still used as a video clip.
          await encode(["-i", src.path], G.imagePieceFilter(piece, frames, normalizeCtx, piece.clip.type === "video" ? "none" : undefined));
        } else {
          throw new RenderInputError(`Clip ${piece.clip.id} uses asset ${src.asset.id}, which has no picture.`);
        }
      } catch (err) {
        throw stageError(what, err);
      }
      progress.update(`mezz:${piece.index}`, 1);
      mezzanine.set(piece.index, out);
    });

    // ---------------------------------------------------------------- 2. chunks
    const textFiles: Array<{ layout: G.TextLayout; files: string[] }> = [];
    for (let li = 0; li < layouts.length; li++) {
      const layout = layouts[li]!;
      const files: string[] = [];
      for (let i = 0; i < layout.lines.length; i++) {
        const name = `text_${li}_${i}.txt`;
        await fs.writeFile(path.join(work, name), layout.lines[i]!, "utf8");
        files.push(name);
      }
      textFiles.push({ layout, files });
    }
    const burn = settings.burnSubtitles && cues.length > 0;
    if (burn) {
      await fs.writeFile(path.join(work, "subs.ass"), buildAss(cues, { width, height, font: fonts.assFamily }), "utf8");
    }

    const chunkFiles: string[] = new Array<string>(chunks.length);
    await runParallel(chunks, encodeConcurrency(), signal, async (chunk, taskSignal) => {
      const startSec = G.frameToSec(chunk.startFrame, rate);
      const endSec = G.frameToSec(chunk.endFrame, rate);
      const overlays: string[] = [];
      for (const { layout, files } of textFiles) {
        if (layout.endSec <= startSec || layout.startSec >= endSec) continue;
        overlays.push(...G.drawtextFilters(layout, layout.bold ? fonts.bold : fonts.regular, (i) => files[i]!));
      }
      if (burn && cues.some((c) => c.endMs / 1000 > startSec && c.startMs / 1000 < endSec)) {
        overlays.push("ass=filename=subs.ass");
      }
      const graph = G.buildChunkGraph(chunk, pieces, { rate, width, height, background, overlays });
      const out = path.join(work, `chunk_${String(chunk.index).padStart(4, "0")}.${profile.chunkExt}`);
      try {
        await runFfmpeg(
          [
            ...graph.inputs.flatMap((pi) => ["-i", mezzanine.get(pi)!]),
            "-filter_complex",
            graph.filter,
            "-map",
            `[${graph.out}]`,
            "-an",
            "-frames:v",
            String(graph.frames),
            ...profile.video,
            out,
          ],
          {
            signal: taskSignal,
            cwd: work,
            durationMs: G.frameToMs(graph.frames, rate),
            onProgress: (f) => progress.update(`chunk:${chunk.index}`, f),
          },
        );
      } catch (err) {
        throw stageError(`assembling chunk ${chunk.index + 1}/${chunks.length}`, err);
      }
      progress.update(`chunk:${chunk.index}`, 1);
      chunkFiles[chunk.index] = path.basename(out);
    });

    // ---------------------------------------------------------------- 3. audio
    const premaster = path.join(work, "premaster.wav");
    const busFiles: G.PremasterInputs = {};
    const busPaths: string[] = [];
    let audioDone = 0;
    const audioRuns = Math.max(1, audio.items.length);
    for (const bus of ["dialogue", "ducked", "main"] as const) {
      const items = busItems.get(bus);
      if (!items?.length) continue;
      const lanes = G.partitionLanes(items);
      const laneFiles: string[] = [];
      for (let li = 0; li < lanes.length; li++) {
        const laneChunks = G.planLaneChunks(lanes[li]!, audio.totalSamples, opts.maxAudioItemsPerChunk ?? G.MAX_AUDIO_ITEMS_PER_CHUNK);
        const chunkWavs: string[] = [];
        for (let ci = 0; ci < laneChunks.length; ci++) {
          checkAborted(signal);
          const ac = laneChunks[ci]!;
          const out = `${bus}_l${li}_c${ci}.wav`;
          const inputArgs = ac.items.flatMap((item) => {
            const w = G.audioItemSource(item);
            return ["-ss", G.sec(w.startSec), "-t", G.sec(w.durationSec), "-i", sources.get(item.assetId)!.path];
          });
          try {
            await runFfmpeg(
              [...inputArgs, "-filter_complex", G.buildAudioChunkGraph(ac), "-map", "[aout]", "-c:a", "pcm_f32le", "-rf64", "auto", out],
              { signal, cwd: work },
            );
          } catch (err) {
            throw stageError(`mixing ${bus} audio`, err);
          }
          audioDone += ac.items.length;
          progress.update("audio", audioDone / audioRuns);
          chunkWavs.push(out);
        }
        laneFiles.push(await concatWavs(work, chunkWavs, `${bus}_l${li}.wav`, signal));
      }
      let busFile: string;
      if (laneFiles.length === 1) {
        busFile = laneFiles[0]!;
      } else {
        busFile = `${bus}_bus.wav`;
        try {
          await runFfmpeg(
            [
              ...laneFiles.flatMap((f) => ["-i", f]),
              "-filter_complex",
              G.buildLaneMixGraph(laneFiles.length, audio.totalSamples),
              "-map",
              "[mix]",
              "-c:a",
              "pcm_f32le",
              "-rf64",
              "auto",
              busFile,
            ],
            { signal, cwd: work },
          );
        } catch (err) {
          throw stageError(`mixing ${bus} audio`, err);
        }
      }
      busFiles[bus] = busPaths.length;
      busPaths.push(busFile);
    }

    const premasterArgs = (mode: "sidechain" | "automation") => [
      ...busPaths.flatMap((f) => ["-i", f]),
      "-filter_complex",
      G.buildPremasterGraph(busFiles, audio.totalSamples, mode, audio.dialogueIntervals),
      "-map",
      "[mix]",
      "-c:a",
      "pcm_f32le",
      "-rf64",
      "auto",
      premaster,
    ];
    try {
      await runFfmpeg(premasterArgs("sidechain"), { signal, cwd: work });
    } catch (err) {
      checkAborted(signal);
      if (busFiles.dialogue === undefined || busFiles.ducked === undefined) throw stageError("mixing audio", err);
      log(`sidechain ducking failed, using volume automation: ${err instanceof Error ? err.message : String(err)}`);
      try {
        await runFfmpeg(premasterArgs("automation"), { signal, cwd: work });
      } catch (err2) {
        throw stageError("mixing audio", err2);
      }
    }
    progress.update("audio", 1);

    // Loudness: two-pass linear loudnorm (single dynamic pass for previews).
    const master = path.join(work, "master.wav");
    try {
      if (preview) {
        await runFfmpeg(
          ["-i", premaster, "-af", `${G.loudnormFilter(settings.loudnessTarget)},aresample=${G.SAMPLE_RATE}`, "-c:a", "pcm_f32le", "-rf64", "auto", master],
          { signal, cwd: work, durationMs: totalMs, onProgress: (f) => progress.update("loudnorm", f) },
        );
      } else {
        const stderr = await ffmpegCapture(
          ["-i", premaster, "-af", `${G.loudnormFilter(settings.loudnessTarget)}:print_format=json`, "-f", "null", "-"],
          { signal, cwd: work },
        );
        progress.update("loudnorm", 0.5);
        const stats = G.parseLoudnormJson(stderr);
        if (G.loudnormUsable(stats)) {
          await runFfmpeg(
            ["-i", premaster, "-af", `${G.loudnormFilter(settings.loudnessTarget, stats)},aresample=${G.SAMPLE_RATE}`, "-c:a", "pcm_f32le", "-rf64", "auto", master],
            { signal, cwd: work, durationMs: totalMs, onProgress: (f) => progress.update("loudnorm", 0.5 + f / 2) },
          );
        } else {
          // Silent (or unmeasurable) programme: nothing to normalize.
          await fs.rename(premaster, master);
        }
      }
    } catch (err) {
      throw stageError("normalizing loudness", err);
    }
    progress.update("loudnorm", 1);

    // ---------------------------------------------------------------- 4. mux
    checkAborted(signal);
    await fs.writeFile(path.join(work, "chunks.txt"), chunkFiles.map((f) => `file '${f}'`).join("\n") + "\n", "utf8");
    const outFile = path.join(work, `output.${profile.ext}`);
    try {
      await runFfmpeg(
        [
          "-f",
          "concat",
          "-safe",
          "0",
          "-i",
          "chunks.txt",
          "-i",
          master,
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-c:v",
          "copy",
          ...profile.audio,
          ...profile.muxer,
          "-metadata",
          `title=${title}`,
          outFile,
        ],
        { signal, cwd: work, durationMs: totalMs, onProgress: (f) => progress.update("mux", f) },
      );
    } catch (err) {
      throw stageError("packaging the output", err);
    }
    progress.update("mux", 1);

    // ---------------------------------------------------------------- 5. assets
    checkAborted(signal);
    let vttAsset: AssetRow | null = null;
    let srtAsset: AssetRow | null = null;
    if (settings.sidecarSubtitles && cues.length) {
      const common = {
        userId: args.userId,
        kind: "subtitle" as const,
        source: "render" as const,
        productionId: args.productionId ?? null,
        processNow: true,
      };
      vttAsset = await createAssetFromBuffer(Buffer.from(buildVtt(cues), "utf8"), {
        ...common,
        mime: "text/vtt",
        title: `${title} (subtitles)`,
        metadata: { format: "vtt", cues: cues.length, renderId: args.renderId ?? null, episodeId: args.episodeId ?? null },
      });
      srtAsset = await createAssetFromBuffer(Buffer.from(buildSrt(cues), "utf8"), {
        ...common,
        mime: "application/x-subrip",
        title: `${title} (subtitles, SRT)`,
        metadata: {
          format: "srt",
          cues: cues.length,
          vttAssetId: vttAsset.id,
          renderId: args.renderId ?? null,
          episodeId: args.episodeId ?? null,
        },
      });
    }
    const output = await createAssetFromFile(outFile, {
      userId: args.userId,
      kind: "video",
      mime: profile.mime,
      source: "render",
      title,
      productionId: args.productionId ?? null,
      width,
      height,
      durationMs: Math.round(totalMs),
      processNow: true,
      metadata: {
        render: {
          renderId: args.renderId ?? null,
          timelineId: args.timelineId ?? null,
          episodeId: args.episodeId ?? null,
          settings,
          fps: rate.value,
          chunks: chunks.length,
          pieces: pieces.length,
        },
        subtitles: vttAsset ? { vttAssetId: vttAsset.id, srtAssetId: srtAsset?.id ?? null } : null,
      },
    });
    progress.update("store", 1);
    progress.finish();
    return { outputAssetId: output.id, subtitleAssetId: vttAsset?.id ?? null, durationMs: Math.round(totalMs) };
  } finally {
    await Promise.all([...sources.values()].map((s) => s.cleanup().catch(() => {})));
    if (!opts.keepWorkDir) await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

/** Concatenate PCM WAV chunks sample-exactly (concat demuxer + stream copy). */
async function concatWavs(work: string, files: string[], out: string, signal?: AbortSignal): Promise<string> {
  if (files.length === 1) return files[0]!;
  const list = `${out}.txt`;
  await fs.writeFile(path.join(work, list), files.map((f) => `file '${f}'`).join("\n") + "\n", "utf8");
  try {
    await runFfmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-rf64", "auto", out], { signal, cwd: work });
  } catch (err) {
    throw stageError("joining audio chunks", err);
  }
  return out;
}
