/**
 * Render style / camera-preset / effect previews: `pnpm previews [--force] [--only style:anime,preset:dolly-in]`.
 *
 * Uses the best configured real models (billed to the admin account: first ADMIN_EMAILS
 * entry, or the first admin user). Without provider keys (or MOCK_MODE=always) it renders
 * designed preview cards instead, so the pipeline works offline. Results are stored under
 * `system/presets/...` and mapped in app_settings "previews"; GET /api/v1/styles and
 * /api/v1/presets then return `previewUrl`. Same job as Admin → Previews.
 */
import { asc, eq, inArray } from "drizzle-orm";
import { boot, shutdown } from "@/server/boot";

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const onlyArg = args.find((a) => a.startsWith("--only"));
  const only = onlyArg ? (onlyArg.includes("=") ? onlyArg.split("=")[1] : args[args.indexOf(onlyArg) + 1])?.split(",").map((s) => s.trim()).filter(Boolean) : undefined;

  await boot({ startWorker: true });
  const { db } = await import("@/server/db");
  const { user } = await import("@/server/db/schema");
  const { env } = await import("@/server/env");
  const { getJob } = await import("@/server/jobs");
  const { enqueuePreviews, previewTargets } = await import("@/server/previews");

  const adminEmails = (env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const [admin] = adminEmails.length
    ? await db.select().from(user).where(inArray(user.email, adminEmails)).limit(1)
    : await db.select().from(user).where(eq(user.role, "admin")).orderBy(asc(user.createdAt)).limit(1);
  if (!admin) {
    console.error("[previews] no admin user found — set ADMIN_EMAILS and sign up (or run `pnpm seed`) first.");
    await shutdown();
    process.exit(1);
  }
  const job = await enqueuePreviews({ userId: admin.id, only, force });
  const total = only?.length ?? previewTargets().length;
  console.log(`[previews] job ${job.id}: up to ${total} previews (billed to ${admin.email})${force ? ", re-rendering existing" : ""}`);
  let last = -1;
  for (;;) {
    const row = await getJob(job.id);
    if (!row) throw new Error("previews job disappeared");
    const pct = Math.round((row.progress ?? 0) * 100);
    if (pct !== last) {
      console.log(`[previews] ${row.status} ${pct}%`);
      last = pct;
    }
    if (row.status === "succeeded" || row.status === "failed" || row.status === "canceled") {
      const result = row.result as { done?: string[]; failed?: Array<{ id: string; error: string }> } | null;
      console.log(`[previews] ${row.status}: ${result?.done?.length ?? 0} rendered, ${result?.failed?.length ?? 0} failed${row.error ? ` (${row.error})` : ""}`);
      for (const f of result?.failed ?? []) console.log(`  - ${f.id}: ${f.error}`);
      break;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  await shutdown();
  process.exit(0);
}

main().catch(async (err) => {
  console.error(err);
  await shutdown().catch(() => {});
  process.exit(1);
});
