import "server-only";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { env } from "@/server/env";
import { runFfmpeg } from "@/server/media";

/** Duration of the first video stream (not the container, which may hold longer audio). */
export function videoStreamDurationMs(file: string, signal?: AbortSignal): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(
      env.FFPROBE_PATH,
      ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=duration:stream_tags=DURATION", "-of", "json", file],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    let out = "";
    child.stdout.on("data", (c: Buffer) => (out += c.toString()));
    const onAbort = () => child.kill("SIGKILL");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", () => resolve(null));
    child.on("close", () => {
      signal?.removeEventListener("abort", onAbort);
      try {
        const s = (JSON.parse(out) as { streams?: Array<{ duration?: string; tags?: { DURATION?: string } }> }).streams?.[0];
        if (!s) return resolve(null);
        const direct = Number.parseFloat(s.duration ?? "");
        if (Number.isFinite(direct)) return resolve(Math.round(direct * 1000));
        // Matroska/WebM keep it as a tag: HH:MM:SS.nnnnnnnnn
        const m = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(s.tags?.DURATION ?? "");
        resolve(m ? Math.round((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000) : null);
      } catch {
        resolve(null);
      }
    });
  });
}

/**
 * Write the last decodable video frame of `src` to `out` (PNG). Seeks near the end of the
 * *video stream* and lets the image muxer overwrite the file for every decoded frame;
 * falls back to decoding the whole stream when the duration is unknown or wrong.
 */
export async function extractLastVideoFrame(src: string, out: string, signal?: AbortSignal): Promise<void> {
  const durationMs = await videoStreamDurationMs(src, signal);
  const windows = durationMs && durationMs > 1500 ? [durationMs - 1500, 0] : [0];
  for (const startMs of windows) {
    await fs.rm(out, { force: true });
    await runFfmpeg(
      [...(startMs > 0 ? ["-ss", (startMs / 1000).toFixed(3)] : []), "-i", src, "-map", "0:v:0", "-an", "-sn", "-update", "1", out],
      { signal },
    );
    try {
      if ((await fs.stat(out)).size > 0) return;
    } catch {
      /* nothing decoded in this window */
    }
  }
  throw new Error("the source has no decodable video frame");
}

/**
 * Run ffmpeg and return its stderr (analysis filters such as `loudnorm print_format=json`
 * report there). Rejects with the stderr tail on a non-zero exit or when aborted.
 */
export function ffmpegCapture(args: string[], opts: { signal?: AbortSignal; cwd?: string } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new Error("ffmpeg aborted"));
      return;
    }
    const child = spawn(env.FFMPEG_PATH, ["-hide_banner", "-nostdin", "-nostats", ...args], {
      cwd: opts.cwd,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
      // Keep the tail only; the JSON report is printed at the very end.
      if (stderr.length > 256_000) stderr = stderr.slice(-128_000);
    });
    const onAbort = () => child.kill("SIGKILL");
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (err) => {
      opts.signal?.removeEventListener("abort", onAbort);
      reject(new Error(`ffmpeg failed to start (${env.FFMPEG_PATH}): ${err.message}`));
    });
    child.on("close", (code) => {
      opts.signal?.removeEventListener("abort", onAbort);
      if (code === 0) resolve(stderr);
      else if (opts.signal?.aborted) reject(new Error("ffmpeg aborted"));
      else reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim().split("\n").slice(-12).join("\n")}`));
    });
  });
}
