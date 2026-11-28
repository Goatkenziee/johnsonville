import "server-only";
/**
 * CONTRACT (owner: WP1 core-generation). The single entry point for running any model.
 * createGeneration validates the model/kind/inputs, estimates credits, debits the right
 * wallet (skipped for BYOK / mock), inserts the generations row and enqueues
 * `generation.run`. Progress + completion are published as `generation.updated` events.
 */
import type { GenerationRow } from "@/server/db/schema";
import type { CreateGenerationInput, GenerationDTO, GenerationParams, TaskKind } from "@/lib/types/generation";
import { notImplemented } from "@/server/notimpl";

export interface CreateGenerationOptions {
  productionId?: string;
  shotId?: string;
  /** Job priority (Director shots use higher priority for the shot currently on air). */
  priority?: number;
  /** Charge credits to the user (default) or skip (production pre-paid, internal utility). */
  skipCredits?: boolean;
  /** Prefer / avoid providers (Director failover). */
  preferProvider?: string;
  excludeProviders?: string[];
}

export async function createGeneration(_userId: string, _input: CreateGenerationInput, _opts?: CreateGenerationOptions): Promise<GenerationRow> {
  return notImplemented("createGeneration");
}
/** Credits a request would cost (0 when the user's own key or the mock provider would serve it). */
export async function estimateGenerationCost(_userId: string, _input: { kind: TaskKind; modelId: string; params: GenerationParams }): Promise<{ credits: number; billing: "platform" | "byok" | "mock"; provider: string | null }> {
  return notImplemented("estimateGenerationCost");
}
export async function getGeneration(_id: string): Promise<GenerationRow | null> {
  return notImplemented("getGeneration");
}
export async function getGenerationDTO(_id: string, _viewerId?: string): Promise<GenerationDTO | null> {
  return notImplemented("getGenerationDTO");
}
export async function listGenerations(_userId: string, _q: { kind?: TaskKind; modality?: "image" | "video" | "audio"; projectId?: string; limit?: number; cursor?: Date | null }): Promise<{ items: GenerationDTO[]; nextCursor: string | null }> {
  return notImplemented("listGenerations");
}
export async function listPublicGenerations(_q: { modality?: "image" | "video"; modelId?: string; limit?: number; cursor?: Date | null; viewerId?: string }): Promise<{ items: GenerationDTO[]; nextCursor: string | null }> {
  return notImplemented("listPublicGenerations");
}
export async function cancelGeneration(_id: string, _userId: string): Promise<void> {
  return notImplemented("cancelGeneration");
}
/** Status snapshot for many generations (Director polling). */
export async function getGenerationsStatus(_ids: string[]): Promise<Array<Pick<GenerationRow, "id" | "status" | "progress" | "error" | "outputAssetIds">>> {
  return notImplemented("getGenerationsStatus");
}
