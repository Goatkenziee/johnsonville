import "server-only";
import { spawn } from "node:child_process";
import { env } from "@/server/env";
import type { FfmpegRunOptions, ProbeResult } from "./index";

/** Run ffmpeg (no shell). Parses `-progress pipe:1` output for progress callbacks. */
export function runFfmpegRaw(args: string[], opts: FfmpegRunOptions = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const full = ["-hide_banner", "-nostdin", "-y", "-progress", "pipe:1", "-nostats", ...args];
    const child = spawn(env.FFMPEG_PATH, full, { cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let buf = "";
    child.stdout.on("data", (chunk: Buffer) => {
      if (!opts.onProgress || !opts.durationMs) return;
      buf += chunk.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(line.trim());
        if (m) {
          const ms = Number(m[1]) / 1000;
          opts.onProgress(Math.max(0, Math.min(1, ms / opts.durationMs)));
        }
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 64_000) stderr = stderr.slice(-32_000);
    });
    const onAbort = () => child.kill("SIGKILL");
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (err) => {
      opts.signal?.removeEventListener("abort", onAbort);
      reject(new Error(`ffmpeg failed to start (${env.FFMPEG_PATH}): ${err.message}`));
    });
    child.on("close", (code) => {
      opts.signal?.removeEventListener("abort", onAbort);
      if (code === 0) resolve();
      else if (opts.signal?.aborted) reject(new Error("ffmpeg aborted"));
      else reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim().split("\n").slice(-12).join("\n")}`));
    });
  });
}

export function runProcess(cmd: string, args: string[], signal?: AbortSignal): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c: Buffer) => (stdout += c.toString()));
    child.stderr.on("data", (c: Buffer) => (stderr += c.toString()));
    const onAbort = () => child.kill("SIGKILL");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (err) => reject(err));
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} exited with ${code}: ${stderr.trim().slice(-2000)}`));
    });
  });
}

const IMAGE_CODECS = new Set(["png", "mjpeg", "webp", "gif", "bmp", "tiff", "avif", "jpegls", "jpeg2000"]);

export async function ffprobe(path: string): Promise<ProbeResult> {
  const { stdout } = await runProcess(env.FFPROBE_PATH, [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    path,
  ]);
  const data = JSON.parse(stdout) as {
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
      nb_frames?: string;
    }>;
    format?: { duration?: string; format_name?: string };
  };
  const streams = data.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video");
  const a = streams.find((s) => s.codec_type === "audio");
  const fmt = data.format?.format_name ?? "";
  const durationSec = Number(data.format?.duration ?? v?.duration ?? a?.duration ?? NaN);
  const isImage =
    !!v &&
    (IMAGE_CODECS.has(v.codec_name ?? "") || /image2|png_pipe|jpeg_pipe|webp_pipe/.test(fmt)) &&
    !a &&
    (!Number.isFinite(durationSec) || durationSec < 0.05 || (v.nb_frames ?? "1") === "1");
  const fpsStr = v?.avg_frame_rate && v.avg_frame_rate !== "0/0" ? v.avg_frame_rate : v?.r_frame_rate;
  let fps: number | null = null;
  if (fpsStr && fpsStr.includes("/")) {
    const [n, d] = fpsStr.split("/").map(Number);
    if (n && d) fps = Math.round((n / d) * 1000) / 1000;
  }
  const kind: ProbeResult["kind"] = isImage ? "image" : v ? "video" : a ? "audio" : "unknown";
  const mime =
    kind === "image"
      ? v?.codec_name === "png"
        ? "image/png"
        : v?.codec_name === "webp"
          ? "image/webp"
          : v?.codec_name === "gif"
            ? "image/gif"
            : "image/jpeg"
      : kind === "video"
        ? fmt.includes("webm")
          ? "video/webm"
          : fmt.includes("mov") || fmt.includes("mp4")
            ? "video/mp4"
            : "video/mp4"
        : kind === "audio"
          ? fmt.includes("wav")
            ? "audio/wav"
            : fmt.includes("ogg")
              ? "audio/ogg"
              : fmt.includes("flac")
                ? "audio/flac"
                : fmt.includes("mp3")
                  ? "audio/mpeg"
                  : "audio/mp4"
          : "application/octet-stream";
  return {
    kind,
    mime,
    width: v?.width ?? null,
    height: v?.height ?? null,
    durationMs: kind === "image" || !Number.isFinite(durationSec) ? null : Math.round(durationSec * 1000),
    fps: kind === "image" ? null : fps,
    hasAudio: !!a,
    hasVideo: !!v && kind !== "image",
    codec: v?.codec_name ?? a?.codec_name ?? null,
  };
}
