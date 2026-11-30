import { customAlphabet } from "nanoid";

const nano = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 16);

/** Prefixed, URL-safe ids: gen_k3j..., ast_..., job_..., prd_... */
export function newId(prefix: string): string {
  return `${prefix}_${nano()}`;
}

export const ID_PREFIX = {
  generation: "gen",
  asset: "ast",
  job: "job",
  project: "prj",
  character: "chr",
  production: "prd",
  episode: "epi",
  shot: "sht",
  message: "msg",
  timeline: "tml",
  render: "rnd",
  apiKey: "key",
  credential: "crd",
  mcp: "mcp",
  notification: "ntf",
  transaction: "txn",
  format: "fmt",
} as const;
