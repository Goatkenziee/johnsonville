import "server-only";
/**
 * CONTRACT (owner: WP4 director). Autonomous productions (one-shot / series / infinite).
 */
import type { ProductionRow } from "@/server/db/schema";
import type { CreateProductionInput } from "@/lib/director/schema";
import { notImplemented } from "@/server/notimpl";

export async function createProduction(_userId: string, _input: CreateProductionInput): Promise<ProductionRow> {
  return notImplemented("createProduction");
}
/** Full state for the studio UI: production + episodes + shots + recent messages (with asset DTOs). */
export async function getProductionState(_id: string, _viewerId: string | null): Promise<unknown> {
  return notImplemented("getProductionState");
}
export async function steerProduction(_id: string, _userId: string, _message: string, _scope?: "next_episode" | "current_episode" | "remaining_shots"): Promise<void> {
  return notImplemented("steerProduction");
}
export async function pauseProduction(_id: string, _userId: string): Promise<void> {
  return notImplemented("pauseProduction");
}
export async function resumeProduction(_id: string, _userId: string): Promise<void> {
  return notImplemented("resumeProduction");
}
export async function stopProduction(_id: string, _userId: string): Promise<void> {
  return notImplemented("stopProduction");
}
export async function approveCheckpoint(_id: string, _userId: string, _checkpoint: "bible" | "storyboard" | "cut", _edits?: unknown): Promise<void> {
  return notImplemented("approveCheckpoint");
}
export async function regenerateShot(_shotId: string, _userId: string, _changes?: { videoPrompt?: string; keyframePrompt?: string; modelId?: string }): Promise<void> {
  return notImplemented("regenerateShot");
}
