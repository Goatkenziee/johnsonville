/**
 * Standalone job worker: `pnpm worker` (WORKER_MODE=external on the web servers).
 * Scale horizontally by running more of these; they coordinate through Postgres.
 */
import { boot, shutdown } from "@/server/boot";

async function main() {
  await boot({ startWorker: true });
  console.log("[worker] running — Ctrl+C to stop");
  const stop = async (signal: string) => {
    console.log(`[worker] ${signal} received, draining…`);
    await shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop("SIGINT"));
  process.on("SIGTERM", () => void stop("SIGTERM"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
