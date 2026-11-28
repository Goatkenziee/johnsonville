import "server-only";
import type { JobDefinition } from "./types";

const g = globalThis as unknown as { __everreelJobDefs?: Map<string, JobDefinition<never>> };

function defs(): Map<string, JobDefinition<never>> {
  if (!g.__everreelJobDefs) g.__everreelJobDefs = new Map();
  return g.__everreelJobDefs;
}

/** Register a job type. Call at module top level in src/server/jobs/handlers/*.ts. */
export function defineJob<P = Record<string, unknown>>(def: JobDefinition<P>): JobDefinition<P> {
  defs().set(def.type, def as unknown as JobDefinition<never>);
  return def;
}

export function getJobDefinition(type: string): JobDefinition<Record<string, unknown>> | undefined {
  return defs().get(type) as JobDefinition<Record<string, unknown>> | undefined;
}

export function registeredJobTypes(): string[] {
  return [...defs().keys()];
}
