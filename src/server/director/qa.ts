import "server-only";
/**
 * Shot QA: L0/L1 FFmpeg detectors (black / frozen frames, unexpected scene cuts, length),
 * then the Claude vision critic on sampled frames vs the cast sheets, location plate and
 * keyframe. Without Claude the verdict always accepts (detector findings are recorded).
 */
import { qaVerdictSchema, type QaVerdict, type ShotSpec, type StoryBible } from "@/lib/director/schema";
import type { AssetRow, ProductionRow } from "@/server/db/schema";
import { assetLocalFile } from "@/server/assets";
import { generateStructured, llmAvailable, type ImagePart } from "@/server/llm";
import { detectVideoDefects, sampleFrames } from "@/server/media";
import { assetImageParts, toImagePart } from "./images";
import { QA_SYSTEM, characterLines } from "./prompts";

export interface QaInput {
  prod: Pick<ProductionRow, "settings">;
  bible: StoryBible;
  spec: ShotSpec;
  clip: AssetRow;
  keyframeAssetId: string | null;
  references: Array<{ assetId: string; label: string }>;
  attempt: number;
  videoPrompt: string;
  signal?: AbortSignal;
}

interface Defects {
  blackRatio: number;
  frozenRatio: number;
  sceneCuts: number;
  durationMs: number;
  issues: string[];
}

function severeDefects(d: Defects, spec: ShotSpec): string[] {
  const out: string[] = [];
  if (d.durationMs > 0 && d.durationMs < 600) out.push(`clip is only ${d.durationMs} ms long`);
  if (d.blackRatio > 0.6) out.push(`${Math.round(d.blackRatio * 100)}% of the clip is black`);
  const expectsMotion = spec.cameraMotionId !== "static" || spec.needs.includes("action");
  if (expectsMotion && d.frozenRatio > 0.95) out.push("the clip is frozen (no motion)");
  if (!spec.continuity.fromPreviousShot && d.sceneCuts > 2) out.push(`${d.sceneCuts} hard cuts inside what should be one take`);
  return out;
}

export async function qaShot(input: QaInput): Promise<QaVerdict> {
  const local = await assetLocalFile(input.clip);
  try {
    let defects: Defects | null = null;
    try {
      defects = await detectVideoDefects(local.path);
    } catch (err) {
      console.warn("[director] defect detection failed:", err instanceof Error ? err.message : err);
    }
    const severe = defects ? severeDefects(defects, input.spec) : [];
    const detectorNotes = defects?.issues.length ? `Detectors: ${defects.issues.join("; ")}` : "Detectors: clean";

    if (!llmAvailable() || !input.prod.settings.qa.enabled) {
      return {
        score: severe.length ? 6 : 8,
        adherence: 8,
        consistency: 8,
        technical: severe.length ? 5 : 8,
        issues: [...(defects?.issues ?? []), ...severe],
        decision: "accept",
        notes: `Auto-accepted (no vision critic configured). ${detectorNotes}`,
      };
    }

    let frames: ImagePart[] = [];
    try {
      const bufs = await sampleFrames(local.path, 6, 768);
      frames = await Promise.all(bufs.map((b, i) => toImagePart(b, `Clip frame ${i + 1} of ${bufs.length}`)));
    } catch (err) {
      console.warn("[director] frame sampling failed:", err instanceof Error ? err.message : err);
    }
    const refs = await assetImageParts(
      [...input.references, ...(input.keyframeAssetId ? [{ assetId: input.keyframeAssetId, label: "Approved first frame (keyframe) of this shot" }] : [])],
      6,
    );
    const prompt = [
      `SHOT SPEC:\n${JSON.stringify(input.spec)}`,
      `PROMPT SENT TO THE VIDEO MODEL:\n${input.videoPrompt}`,
      `CHARACTER IDENTITY (canonical):\n${characterLines(input.bible, input.spec.characters) || "(no characters in this shot)"}`,
      `CONTINUITY RULES:\n${input.bible.continuityRules.map((r) => `- ${r}`).join("\n")}`,
      `MEASUREMENTS: duration ${defects?.durationMs ?? input.clip.durationMs ?? "?"} ms (planned ${input.spec.durationSec} s), black ${(defects?.blackRatio ?? 0).toFixed(2)}, frozen ${(defects?.frozenRatio ?? 0).toFixed(2)}, scene cuts ${defects?.sceneCuts ?? 0}. ${detectorNotes}`,
      `This is attempt ${input.attempt + 1}. Minimum acceptable score: ${input.prod.settings.qa.minScore}.`,
      "The reference images come first, then the clip frames in time order. Return the verdict.",
    ].join("\n\n");
    let verdict: QaVerdict;
    try {
      verdict = await generateStructured({ system: QA_SYSTEM, prompt, schema: qaVerdictSchema, images: [...refs, ...frames], effort: "medium", maxTokens: 8_000, signal: input.signal });
    } catch (err) {
      if (input.signal?.aborted) throw err;
      // A critic failure must not block production: fall back to the detectors.
      return {
        score: severe.length ? 5 : 7,
        adherence: 7,
        consistency: 7,
        technical: severe.length ? 4 : 7,
        issues: severe,
        decision: severe.length ? "retry" : "accept",
        notes: `Vision critic unavailable (${err instanceof Error ? err.message : String(err)}). ${detectorNotes}`,
      };
    }
    if (severe.length) {
      verdict = { ...verdict, decision: "retry", score: Math.min(verdict.score, 5), issues: [...new Set([...verdict.issues, ...severe])] };
    } else if (verdict.decision !== "retry" && verdict.score < input.prod.settings.qa.minScore) {
      verdict = { ...verdict, decision: "retry" };
    }
    return verdict;
  } finally {
    await local.cleanup().catch(() => {});
  }
}
