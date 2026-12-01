import "server-only";
import { ensureMigrated } from "@/server/db";
import { env } from "@/server/env";

/**
 * Process boot: migrations, provider + job registration, and (optionally) the
 * embedded worker. Safe to call many times; work happens once per process.
 */
const g = globalThis as unknown as { __everreelBoot?: Promise<void>; __everreelWorker?: { stop: () => Promise<void> } };

export function boot(opts: { startWorker?: boolean } = {}): Promise<void> {
  if (!g.__everreelBoot) {
    g.__everreelBoot = (async () => {
      await ensureMigrated();
      await import("@/server/providers");
      await import("@/server/jobs/handlers");
      await (await import("@/server/jobs/handlers/maintenance")).ensureMaintenanceScheduled().catch((err) => console.error("[boot] maintenance scheduling failed", err));
      const wantWorker = opts.startWorker ?? env.WORKER_MODE === "embedded";
      if (wantWorker && !g.__everreelWorker) {
        const { startWorker } = await import("@/server/jobs/worker");
        g.__everreelWorker = startWorker();
        console.log("[boot] embedded worker started");
      }
    })().catch((err) => {
      g.__everreelBoot = undefined;
      console.error("[boot] failed", err);
      throw err;
    });
  }
  return g.__everreelBoot;
}

export async function shutdown(): Promise<void> {
  await g.__everreelWorker?.stop();
  g.__everreelWorker = undefined;
}
