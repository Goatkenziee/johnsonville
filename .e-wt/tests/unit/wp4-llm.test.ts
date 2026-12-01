/**
 * WP4: the Claude layer without network — every Director schema converts to an API output
 * format (numeric bounds rewritten by the SDK transform), the converted format parses valid
 * JSON back through zod, and the deterministic planner produces schema-valid documents.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import {
  editReviewSchema,
  episodeScriptSchema,
  episodeSummarySchema,
  qaVerdictSchema,
  shotSpecSchema,
  storyBibleSchema,
} from "@/lib/director/schema";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "wp4-llm-"));
delete process.env.ANTHROPIC_API_KEY;

const SCHEMAS = {
  storyBible: storyBibleSchema,
  episodeScript: episodeScriptSchema,
  shotSpec: shotSpecSchema,
  qaVerdict: qaVerdictSchema,
  editReview: editReviewSchema,
  episodeSummary: episodeSummarySchema,
};

/** Keywords the structured-output JSON schema subset does not accept. */
const UNSUPPORTED = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "multipleOf"];

function findKeys(node: unknown, keys: string[], found: string[] = [], at = "$"): string[] {
  if (Array.isArray(node)) node.forEach((n, i) => findKeys(n, keys, found, `${at}[${i}]`));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (keys.includes(k) && typeof v === "number") found.push(`${at}.${k}`);
      findKeys(v, keys, found, `${at}.${k}`);
    }
  }
  return found;
}

describe("structured output formats", () => {
  for (const [name, schema] of Object.entries(SCHEMAS)) {
    it(`${name} converts with zodOutputFormat and betaZodOutputFormat`, () => {
      for (const fmt of [zodOutputFormat(schema), betaZodOutputFormat(schema)]) {
        expect(fmt.type).toBe("json_schema");
        expect(fmt.schema).toBeTypeOf("object");
        expect((fmt.schema as { type?: string }).type).toBe("object");
        expect(findKeys(fmt.schema, UNSUPPORTED)).toEqual([]);
        // Objects are closed (strict structured outputs).
        expect(JSON.stringify(fmt.schema)).toContain('"additionalProperties":false');
      }
    });
  }

  it("parses a valid answer back through the zod schema and rejects a bound violation", () => {
    const fmt = betaZodOutputFormat(qaVerdictSchema);
    const ok = { score: 8, adherence: 8, consistency: 7, technical: 9, issues: [], decision: "accept", notes: "clean" };
    expect(fmt.parse(JSON.stringify(ok))).toMatchObject({ decision: "accept" });
    expect(() => fmt.parse(JSON.stringify({ ...ok, score: 14 }))).toThrow();
  });
});

describe("llm module without a key", () => {
  let llm: typeof import("@/server/llm");
  beforeAll(async () => {
    llm = await import("@/server/llm");
  });

  it("reports unavailable and falls back", async () => {
    expect(llm.llmAvailable()).toBe(false);
    await expect(llm.enhancePrompt("a cat on a roof", { kind: "text-to-image" })).resolves.toBe("a cat on a roof");
    await expect(llm.generateStructured({ system: "s", prompt: "p", schema: qaVerdictSchema })).rejects.toBeInstanceOf(llm.LlmUnavailableError);
  });
});

describe("deterministic planner", () => {
  it("produces schema-valid bibles and scripts that hit the target duration", async () => {
    const { mockBible, mockScript } = await import("@/server/director/mock-planner");
    const { normalizeBible, normalizeScript } = await import("@/server/director/planner");
    const bible = normalizeBible(
      mockBible({ prompt: "A lighthouse keeper befriends a storm spirit", format: "short_film", mode: "series", language: "en-US", linked: [{ name: "Ada", description: "a woman in her sixties, white braid, sea-grey eyes" }], maxEpisodes: 3 }),
    );
    expect(storyBibleSchema.safeParse(bible).success).toBe(true);
    expect(bible.characters[0]!.name).toBe("Ada");
    expect(new Set(bible.characters.map((c) => c.key)).size).toBe(bible.characters.length);
    for (const target of [10, 20, 60, 180]) {
      const script = normalizeScript(mockScript({ bible, episodeIndex: 1, targetSeconds: target, format: "short_film", memory: { episodes: [], openThreads: [], facts: [], characterStates: {} }, steering: ["more rain"] }), bible, 1, target);
      expect(episodeScriptSchema.safeParse(script).success).toBe(true);
      const total = script.shots.reduce((a, s) => a + s.durationSec, 0);
      expect(Math.abs(total - target) / target).toBeLessThan(0.3);
      expect(new Set(script.shots.map((s) => s.key)).size).toBe(script.shots.length);
      expect(script.shots[0]!.continuity.fromPreviousShot).toBe(false);
      expect(script.synopsis).toContain("more rain");
    }
  });
});
