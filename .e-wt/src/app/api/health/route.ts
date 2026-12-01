import { sql } from "drizzle-orm";
import { boot } from "@/server/boot";
import { db, dbDriver } from "@/server/db";

export const dynamic = "force-dynamic";

/** Liveness + readiness for Render / Railway / Docker health checks. */
export async function GET(): Promise<Response> {
  try {
    await boot();
    await db.execute(sql`select 1`);
    return Response.json({ ok: true, db: dbDriver(), time: new Date().toISOString() });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 503 },
    );
  }
}
