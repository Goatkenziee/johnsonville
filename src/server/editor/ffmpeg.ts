import "server-only";
import { spawn } from "node:child_process";
import { env } from "@/server/env";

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
