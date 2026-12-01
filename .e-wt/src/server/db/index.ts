import "server-only";
import fs from "node:fs";
import path from "node:path";
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import postgres from "postgres";
import { PGlite } from "@electric-sql/pglite";
import { env } from "@/server/env";
import * as schema from "./schema";

export type Schema = typeof schema;
/**
 * Both drivers expose the same Drizzle query-builder API. We type the db as the
 * postgres-js flavor; avoid relying on raw `db.execute()` result shapes (they differ
 * between drivers) — use the query builder, or `rows()` below for raw SQL.
 */
export type DB = PostgresJsDatabase<Schema>;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

type DbState = {
  db: DB;
  driver: "postgres" | "pglite";
  close: () => Promise<void>;
  migrated?: Promise<void>;
  /** postgres-js client, for LISTEN/NOTIFY (null for PGlite). */
  pg: import("postgres").Sql | null;
};

const g = globalThis as unknown as { __everreelDb?: DbState };

function create(): DbState {
  if (env.DATABASE_URL) {
    const client = postgres(env.DATABASE_URL, {
      max: Number(process.env.DATABASE_POOL_SIZE ?? 10),
      prepare: false,
      onnotice: () => {},
    });
    const db = drizzlePostgres(client, { schema });
    return { db, driver: "postgres", pg: client, close: () => client.end({ timeout: 5 }) };
  }
  const dir = path.resolve(env.DATA_DIR, "pglite");
  fs.mkdirSync(dir, { recursive: true });
  const client = new PGlite(dir);
  const db = drizzlePglite(client, { schema }) as unknown as DB;
  return { db, driver: "pglite", pg: null, close: () => client.close() };
}

function state(): DbState {
  if (!g.__everreelDb) g.__everreelDb = create();
  return g.__everreelDb;
}

/** The shared Drizzle instance. */
export const db: DB = new Proxy({} as DB, {
  get(_t, prop, receiver) {
    const real = state().db as unknown as Record<string | symbol, unknown>;
    const value = Reflect.get(real, prop, receiver);
    return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(real) : value;
  },
});

export function dbDriver(): "postgres" | "pglite" {
  return state().driver;
}

/** Raw postgres-js client (null on PGlite). Used for LISTEN/NOTIFY fan-out. */
export function pgClient(): import("postgres").Sql | null {
  return state().pg;
}

export async function closeDb(): Promise<void> {
  const s = g.__everreelDb;
  if (s) {
    g.__everreelDb = undefined;
    await s.close();
  }
}

/** Normalize raw `db.execute()` results across drivers into a plain row array. */
export function rows<T = Record<string, unknown>>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === "object" && "rows" in result) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

/**
 * Apply pending migrations from ./drizzle exactly once per process.
 * Called by instrumentation (web), the worker entrypoint and scripts.
 */
export function ensureMigrated(): Promise<void> {
  const s = state();
  if (!s.migrated) {
    s.migrated = (async () => {
      if (!env.AUTO_MIGRATE) return;
      const migrationsFolder = path.resolve(process.cwd(), "drizzle");
      if (!fs.existsSync(path.join(migrationsFolder, "meta", "_journal.json"))) {
        console.warn(`[db] no migrations found in ${migrationsFolder}; run \`pnpm db:generate\``);
        return;
      }
      if (s.driver === "postgres") {
        const { migrate } = await import("drizzle-orm/postgres-js/migrator");
        await migrate(s.db, { migrationsFolder });
      } else {
        const { migrate } = await import("drizzle-orm/pglite/migrator");
        await migrate(s.db as never, { migrationsFolder });
      }
    })().catch((err) => {
      s.migrated = undefined;
      throw err;
    });
  }
  return s.migrated;
}

export { schema };
