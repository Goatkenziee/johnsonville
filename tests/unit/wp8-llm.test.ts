/**
 * WP8 Claude tool loop with a scripted fake Messages API: request shape (adaptive thinking,
 * effort, fallback beta, tool schemas), parallel tool calls with live chips, zod validation
 * errors returned as tool errors, re-entrant waits on generations, and the final reply.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { WorkerHandle } from "@/server/jobs/worker";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "wp8-llm-"));
process.env.WORKER_MODE = "off";
process.env.MOCK_MODE = "always";
process.env.SIGNUP_CREDITS = "1000";
delete process.env.ANTHROPIC_API_KEY;

const USER = "usr_wp8llm";

interface Call {
  params: {
    model: string;
    thinking?: { type: string };
    output_config?: { effort?: string };
    betas?: string[];
    fallbacks?: string;
    tools: Array<{ name: string; input_schema: { type: string }; strict?: boolean }>;
    messages: Array<{ role: string; content: unknown }>;
  };
}
const calls: Call[] = [];
const replies: Array<Record<string, unknown>> = [];

vi.mock("@/server/llm", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/server/llm")>();
  return {
    ...orig,
    llmAvailable: () => true,
    anthropic: () => ({
      beta: {
        messages: {
          create: async (params: Call["params"]) => {
            calls.push({ params: structuredClone(params) });
            const next = replies.shift();
            if (!next) throw new Error("no scripted reply left");
            return next;
          },
        },
      },
    }),
  };
});

let worker: WorkerHandle;
let productionId = "";

beforeAll(async () => {
  const { boot } = await import("@/server/boot");
  await boot({ startWorker: false });
  const { db } = await import("@/server/db");
  const schema = await import("@/server/db/schema");
  const credits = await import("@/server/credits");
  const { mockBible } = await import("@/server/director/mock-planner");
  const { productionSettingsSchema } = await import("@/lib/director/schema");
  const { newId } = await import("@/lib/ids");
  await db.insert(schema.user).values({ id: USER, name: "WP8 LLM", email: "wp8llm@example.com", emailVerified: true });
  await credits.ensureWallet(USER);
  productionId = newId("prd");
  const bible = mockBible({ prompt: "A lighthouse at the end of the world", title: "The Last Light", format: "short_film", mode: "one_shot", style: null, language: "en-US", linked: [], maxEpisodes: 1 });
  // A finished production (no tick job runs), so only the chat job does work.
  await db.insert(schema.productions).values({
    id: productionId,
    userId: USER,
    title: "The Last Light",
    prompt: "A lighthouse at the end of the world",
    format: "short_film",
    mode: "one_shot",
    status: "completed",
    aspectRatio: "16:9",
    qualityTier: "standard",
    targetEpisodeSeconds: 30,
    maxEpisodes: 1,
    settings: productionSettingsSchema.parse({}),
    bible,
  });
  const { startWorker } = await import("@/server/jobs/worker");
  worker = startWorker({ concurrency: 4, heavyConcurrency: 1, idleIntervalMs: 150 });
});

afterAll(async () => {
  await worker?.stop(10_000);
});

describe("wp8: Claude tool loop", () => {
  it("runs tools from a scripted Claude, resumes after waits and posts the reply", async () => {
    replies.push(
      {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        stop_reason: "tool_use",
        content: [
          { type: "text", text: "Making that poster." },
          { type: "tool_use", id: "tu_img", name: "generate_image", input: { prompt: "A poster: a lone lighthouse in a storm", modelId: "nano-banana-pro", setAsCover: true } },
          { type: "tool_use", id: "tu_models", name: "list_models", input: { kind: "text-to-image", search: "nano" } },
          { type: "tool_use", id: "tu_bad", name: "edit_episode", input: { ops: [] } },
        ],
        usage: { input_tokens: 10, output_tokens: 10 },
      },
      {
        id: "msg_2",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        stop_reason: "end_turn",
        content: [{ type: "text", text: "Your poster is ready and set as the cover." }],
        usage: { input_tokens: 10, output_tokens: 10 },
      },
    );
    const chat = await import("@/server/director/chat");
    const { messageId } = await chat.startDirectorChat(productionId, USER, { message: "Make me a poster with Nano Banana" });
    const deadline = Date.now() + 60_000;
    let turn: Awaited<ReturnType<typeof chat.chatTurnMessages>> = [];
    while (Date.now() < deadline) {
      turn = await chat.chatTurnMessages(productionId, messageId);
      if (turn.some((m) => m.kind === "chat" && m.role === "director")) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const reply = turn.find((m) => m.kind === "chat" && m.role === "director");
    expect(reply?.content).toBe("Your poster is ready and set as the cover.");

    // Request shape.
    expect(calls).toHaveLength(2);
    const p = calls[0]!.params;
    expect(p.thinking).toEqual({ type: "adaptive" });
    expect(p.output_config?.effort).toBe("medium");
    expect(p.betas).toContain("server-side-fallback-2026-07-01");
    expect(p.fallbacks).toBe("default");
    expect(p.tools.map((t) => t.name).sort()).toEqual(
      ["add_scene", "change_music", "change_voice", "control", "edit_episode", "generate_image", "generate_video", "get_production_state", "list_models", "regenerate_shot", "set_series_options", "steer_story"].sort(),
    );
    for (const t of p.tools) expect(t.input_schema.type).toBe("object");
    const first = p.messages[0]!;
    expect(first.role).toBe("user");
    expect(String(first.content)).toContain("<production_state>");
    expect(String(first.content)).toContain("Make me a poster with Nano Banana");

    // Tool results went back in one user turn, after the assistant turn.
    const second = calls[1]!.params.messages;
    expect(second.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    const results = second[2]!.content as Array<{ type: string; tool_use_id: string; content: string; is_error?: boolean }>;
    expect(results.map((r) => r.tool_use_id)).toEqual(["tu_img", "tu_models", "tu_bad"]);
    const img = JSON.parse(results[0]!.content) as { ok: boolean; assetIds: string[] };
    expect(img.ok).toBe(true);
    expect(img.assetIds).toHaveLength(1);
    expect(results[1]!.is_error).toBeUndefined();
    expect(JSON.parse(results[1]!.content).models.some((m: { id: string }) => m.id === "nano-banana-pro")).toBe(true);
    expect(results[2]!.is_error).toBe(true);
    expect(results[2]!.content).toMatch(/Invalid input/);

    // Live chips: one per valid tool call, finished (invalid input only goes back to Claude).
    const chips = turn.filter((m) => m.kind === "action");
    expect(chips).toHaveLength(2);
    const byTool = (tool: string) => chips.find((c) => (c.data as { tool: string }).tool === tool)!.data as { status: string; assetIds?: string[] };
    expect(byTool("generate_image").status).toBe("done");
    expect(byTool("generate_image").assetIds).toEqual(img.assetIds);
    expect(chips.some((c) => (c.data as { tool: string }).tool === "edit_episode")).toBe(false);
    const { loadProduction } = await import("@/server/director/store");
    expect((await loadProduction(productionId))?.coverAssetId).toBe(img.assetIds[0]);
  }, 90_000);

  it("produces valid tool JSON schemas", async () => {
    const { chatToolDefinitions } = await import("@/server/director/chat");
    const defs = chatToolDefinitions();
    for (const d of defs) {
      const schema = d.input_schema as { type: string; properties?: Record<string, unknown>; additionalProperties?: boolean };
      expect(schema.type).toBe("object");
      expect(schema.additionalProperties).toBe(false);
      expect(d.description!.length).toBeGreaterThan(20);
    }
    const edit = defs.find((d) => d.name === "edit_episode")!.input_schema as { required?: string[] };
    expect(edit.required).toEqual(["ops"]);
  });
});
