import "server-only";
/**
 * format.analyze job body. Phases (re-entrant, state persisted by the worker):
 *   gather  URL metadata, clip probe + scene cuts, start speech-to-text if the clip has audio
 *   stt     wait for the transcript (never blocks a worker slot), then
 *   build   Claude (or heuristic) spec -> formats.status "ready"
 */
import { assetLocalFile, getAsset, getAssets } from "@/server/assets";
import { generationOutcomes, startTranscription } from "./transcribe";
import { notifySafe } from "@/server/notifications";
import type { JobContext, JobOutcome } from "@/server/jobs";
import { loadFormat, patchFormat } from "./index";
import { analyzeClip, buildFormatSpec, usableTranscript, type ClipAnalysis } from "./analyze";
import { fetchThumbnail, fetchUrlMetadata } from "./meta";
import type { FormatSourceMeta } from "@/lib/director/format";
import type { ImagePart } from "@/server/llm";
import fs from "node:fs/promises";

interface Payload extends Record<string, unknown> {
  formatId: string;
  nameGiven?: boolean;
}

interface State extends Record<string, unknown> {
  phase?: "stt";
  meta?: FormatSourceMeta;
  platform?: string;
  stats?: ClipAnalysis["stats"];
  sttGenId?: string | null;
  sttStartedAt?: number;
  warnings?: string[];
}

const STT_TIMEOUT_MS = 8 * 60_000;

async function readTranscript(assetIds: string[]): Promise<string | undefined> {
  const rows = (await getAssets(assetIds)).filter((a) => a.kind === "document" || a.mime.startsWith("text/"));
  const text = rows.find((a) => a.mime === "text/plain") ?? rows.find((a) => a.mime.startsWith("text/"));
  if (!text) return undefined;
  const { path, cleanup } = await assetLocalFile(text);
  try {
    return usableTranscript((await fs.readFile(path, "utf8")).slice(0, 40_000));
  } finally {
    await cleanup().catch(() => undefined);
  }
}

export async function runFormatAnalyze(ctx: JobContext<Payload>): Promise<JobOutcome> {
  const row = await loadFormat(ctx.payload.formatId);
  if (!row) return { status: "done", result: { skipped: "format deleted" } };
  const state = ctx.state as State;
  const warnings = [...(state.warnings ?? [])];
  let meta: FormatSourceMeta = { ...(state.meta ?? row.sourceMeta ?? {}) };
  let platform = state.platform ?? row.sourcePlatform;
  let stats = state.stats;
  let transcript: string | undefined = meta.transcript;
  const asset = row.sourceAssetId ? await getAsset(row.sourceAssetId) : null;
  if (row.sourceAssetId && (!asset || asset.deletedAt)) return { status: "fail", error: "The reference video was deleted", retryable: false };

  if (!state.phase) {
    // ---- gather ---------------------------------------------------------
    if (row.sourceUrl) {
      const fetched = await fetchUrlMetadata(row.sourceUrl);
      platform = fetched.platform;
      meta = { ...meta, ...Object.fromEntries(Object.entries(fetched.meta).filter(([, v]) => v !== undefined)) } as FormatSourceMeta;
      warnings.push(...(fetched.meta.warnings ?? []));
    }
    let sttGenId: string | null = null;
    if (asset) {
      const clip = await analyzeClip(asset);
      stats = clip.stats;
      meta.durationSec ??= clip.probe.durationMs ? Math.round(clip.probe.durationMs / 100) / 10 : undefined;
      if (clip.probe.hasAudio || asset.kind === "audio") {
        const started = await startTranscription(ctx, row.userId, asset, row.id).catch((err: unknown) => {
          warnings.push(`Speech-to-text unavailable: ${err instanceof Error ? err.message : String(err)}`);
          return null;
        });
        sttGenId = started;
      }
    }
    await patchFormat(row.id, { sourceMeta: { ...meta, stats, warnings: warnings.length ? warnings : undefined }, sourcePlatform: platform as typeof row.sourcePlatform });
    if (sttGenId) {
      return { status: "wait", delayMs: 3_000, state: { phase: "stt", meta, platform, stats, sttGenId, sttStartedAt: Date.now(), warnings } satisfies State };
    }
  } else if (state.sttGenId) {
    // ---- stt ------------------------------------------------------------
    const out = (await generationOutcomes([state.sttGenId])).get(state.sttGenId);
    if (out?.state === "pending" && Date.now() - (state.sttStartedAt ?? 0) < STT_TIMEOUT_MS) {
      return { status: "wait", delayMs: 4_000, state };
    }
    if (out?.state === "succeeded") transcript = await readTranscript(out.assetIds).catch(() => undefined);
    else warnings.push(out?.state === "failed" ? `Speech-to-text failed: ${out.error}` : "Speech-to-text timed out");
  }

  // ---- build --------------------------------------------------------------
  let clip: ClipAnalysis | null = null;
  const images: ImagePart[] = [];
  if (asset) {
    clip = await analyzeClip(asset).catch(() => null);
    if (clip) {
      images.push(...clip.images);
      clip.stats = { ...clip.stats, ...(stats ?? {}) };
    }
  }
  if (!images.length && meta.thumbnailUrl) {
    const thumb = await fetchThumbnail(meta.thumbnailUrl);
    if (thumb) images.push({ ...thumb, label: "Thumbnail of the reference video:" });
  }
  if (transcript) {
    const words = transcript.split(/\s+/).filter(Boolean).length;
    const dur = meta.durationSec;
    meta.transcript = transcript.slice(0, 6000);
    meta.stats = { ...(meta.stats ?? {}), ...(stats ?? {}), speechWords: words, wpm: dur && dur > 5 ? Math.round((words / dur) * 60) : undefined };
  }
  if (!row.sourceUrl && !asset && !meta.notes) warnings.push("No reference was available; the spec is a generic starter");

  const built = await buildFormatSpec(
    { name: ctx.payload.nameGiven ? row.name : undefined, meta, platform, clip, images, transcript, notes: meta.notes },
    ctx.signal,
  );
  warnings.push(...built.warnings);
  await patchFormat(row.id, {
    name: ctx.payload.nameGiven ? row.name : built.spec.name,
    description: row.description ?? built.spec.loglinePattern,
    spec: built.spec,
    status: "ready",
    error: null,
    sourcePlatform: platform as typeof row.sourcePlatform,
    sourceMeta: { ...meta, stats: { ...(meta.stats ?? {}), ...(stats ?? {}) }, analyzer: built.analyzer, warnings: warnings.length ? [...new Set(warnings)] : undefined },
  });
  await notifySafe(row.userId, { type: "format.ready", title: `Format "${built.spec.name}" is ready`, body: "Start a production in this format any time.", href: `/app/formats/${row.id}` });
  return { status: "done", result: { analyzer: built.analyzer } };
}

export async function onFormatAnalyzeFailure(ctx: JobContext<Payload>, error: string): Promise<void> {
  await patchFormat(ctx.payload.formatId, { status: "failed", error: error.slice(0, 500) });
}
