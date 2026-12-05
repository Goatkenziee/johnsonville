import "server-only";
/**
 * Pre-production jobs:
 *  - `director.bible`  story bible (Claude showrunner / template planner)
 *  - `director.cast`   character turnaround sheets, location plates, voice casting
 *  - `director.script` episode N script + shot rows (consumes steering notes)
 *  - `director.replan` revise unstarted shots after a "remaining_shots" note
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db";
import { characters, shots, type CharacterRow, type ProductionRow } from "@/server/db/schema";
import { getAssets } from "@/server/assets";
import type { JobContext, JobOutcome } from "@/server/jobs";
import { selectRoute } from "@/server/providers/registry";
import { newId } from "@/lib/ids";
import { generationOutcomes, startGeneration } from "./gen";
import { assetImageParts } from "./images";
import { JOB, isFundingError, pauseForFunding } from "./lifecycle";
import { NARRATOR_KEY } from "@/lib/director/format";
import { planBible, planEpisode, replanShots } from "./planner";
import { platePrompt, sheetPrompt } from "./prompts";
import { routeAudio, routeImage } from "./routing";
import {
  activeJobsByRef,
  addMessage,
  listEpisodes,
  listShots,
  loadEpisode,
  loadProduction,
  markSteersConsumed,
  pendingSteers,
  updateEpisode,
  updateProduction,
  updateShot,
} from "./store";
import { pickVoice } from "./voices";
import { slugForRename } from "./slug";
import { styleText } from "@/lib/director/styles";

const POLL_MS = 8_000;

async function linkedCharacters(prod: ProductionRow): Promise<CharacterRow[]> {
  const ids = prod.settings.characterIds;
  if (!ids.length) return [];
  return db
    .select()
    .from(characters)
    .where(and(eq(characters.userId, prod.userId), inArray(characters.id, ids)));
}

function active(prod: ProductionRow | null): prod is ProductionRow {
  return !!prod && prod.status !== "stopped" && prod.status !== "failed" && prod.status !== "completed";
}

// ---------------------------------------------------------------------------
// Bible
// ---------------------------------------------------------------------------

export async function runBibleJob(ctx: JobContext<{ productionId: string }>): Promise<JobOutcome> {
  const prod = await loadProduction(ctx.payload.productionId);
  if (!active(prod)) return { status: "done", result: { skipped: true } };
  if (prod.bible) return { status: "done", result: { existing: true } };
  const linked = await linkedCharacters(prod);
  const images = await assetImageParts(
    [
      ...prod.settings.styleReferenceAssetIds.map((id) => ({ assetId: id, label: "Style reference" })),
      ...linked.flatMap((ch) => [ch.sheetAssetId, ...ch.referenceAssetIds].filter(Boolean).slice(0, 2).map((id) => ({ assetId: id, label: `Cast reference: ${ch.name}` }))),
    ],
    8,
  );
  const bible = await planBible(prod, { linked: linked.map((c) => ({ name: c.name, description: c.description })), images, signal: ctx.signal });
  const userTitled = !!prod.title && prod.title !== "Untitled production";
  // An untitled public production also gets a share link with its new name.
  const slug = userTitled ? null : slugForRename(prod.publicSlug, bible.title);
  await updateProduction(prod.id, {
    bible,
    logline: bible.logline,
    ...(userTitled ? {} : { title: bible.title.slice(0, 200) }),
    ...(slug ? { publicSlug: slug } : {}),
  });
  await addMessage(prod, {
    kind: "milestone",
    content: `Story bible ready: "${bible.title}" — ${bible.logline} Cast: ${bible.characters.map((c) => c.name).join(", ")}. Look: ${bible.visualStyle.summary}`,
    data: { stage: "bible" },
  });
  return { status: "done" };
}

// ---------------------------------------------------------------------------
// Casting
// ---------------------------------------------------------------------------

interface CastState {
  sheets?: Record<string, string | null>;
  plates?: Record<string, string | null>;
}

export async function runCastJob(ctx: JobContext<{ productionId: string }>): Promise<JobOutcome> {
  const prod = await loadProduction(ctx.payload.productionId);
  if (!active(prod)) return { status: "done", result: { skipped: true } };
  const bible = prod.bible;
  if (!bible) return { status: "fail", error: "No story bible", retryable: false };
  const state: CastState = { ...(ctx.state as CastState) };
  const linked = await linkedCharacters(prod);
  const byName = new Map(linked.map((c) => [c.name.trim().toLowerCase(), c]));
  const castMap = { ...prod.castMap };
  const locationMap = { ...prod.locationMap };

  try {
    if (!state.sheets) {
      state.sheets = {};
      state.plates = {};
      const started: string[] = [];
      for (const ch of bible.characters) {
        const link = byName.get(ch.name.trim().toLowerCase());
        castMap[ch.key] = { ...castMap[ch.key], ...(link ? { characterId: link.id } : {}) };
        if (ch.key === NARRATOR_KEY) continue; // voice-over only: no on-screen identity to draw
        if (castMap[ch.key]?.sheetAssetId) continue;
        if (link?.sheetAssetId) {
          castMap[ch.key] = { ...castMap[ch.key], sheetAssetId: link.sheetAssetId };
          continue;
        }
        const refs = link?.referenceAssetIds.slice(0, 4) ?? [];
        const choice = (await routeImage(prod, { withReferences: refs.length > 0, aspectRatio: "16:9" }))[0];
        if (!choice) break;
        const kind = refs.length && choice.kind !== "text-to-image" ? choice.kind : choice.model.kinds.includes("text-to-image") ? "text-to-image" : null;
        if (!kind) continue;
        state.sheets[ch.key] = await startGeneration(ctx, prod, {
          kind,
          modelId: choice.model.id,
          key: `cast:${ch.key}:${choice.model.id}`,
          params: { prompt: sheetPrompt(bible, ch, styleText(prod)), aspectRatio: "16:9", numOutputs: 1 },
          inputs: kind === "text-to-image" ? [] : refs.map((id) => ({ role: "reference" as const, assetId: id })),
        });
        started.push(ch.name);
      }
      for (const loc of bible.locations) {
        if (locationMap[loc.key]) continue;
        const styleRefs = prod.settings.styleReferenceAssetIds.slice(0, 3);
        const choice = (await routeImage(prod, { withReferences: styleRefs.length > 0 }))[0];
        if (!choice) break;
        const kind = styleRefs.length && choice.kind !== "text-to-image" ? choice.kind : choice.model.kinds.includes("text-to-image") ? "text-to-image" : null;
        if (!kind) continue;
        state.plates![loc.key] = await startGeneration(ctx, prod, {
          kind,
          modelId: choice.model.id,
          key: `plate:${loc.key}:${choice.model.id}`,
          params: { prompt: platePrompt(bible, loc, styleText(prod)), aspectRatio: prod.aspectRatio as never, numOutputs: 1 },
          inputs: kind === "text-to-image" ? [] : styleRefs.map((id) => ({ role: "style" as const, assetId: id })),
        });
      }
      // Voices: overrides > linked character voice > casting by description.
      const tts = await routeAudio(prod, "tts");
      const provider = tts ? ((await selectRoute(prod.userId, tts.model, tts.kind))?.adapter.info.id ?? "mock") : "mock";
      const used = new Set<string>();
      for (const ch of bible.characters) {
        const link = byName.get(ch.name.trim().toLowerCase());
        const voiceId = prod.settings.voiceOverrides[ch.key] ?? link?.voice?.voiceId ?? castMap[ch.key]?.voiceId ?? pickVoice(`${ch.voice.description} ${ch.role}`, ch.voice.gender, provider, used).id;
        used.add(voiceId);
        castMap[ch.key] = { ...castMap[ch.key], voiceId };
      }
      await updateProduction(prod.id, { castMap, locationMap });
      await addMessage(prod, {
        kind: "action",
        content: `Casting: drawing turnaround sheets${started.length ? ` for ${started.join(", ")}` : ""} and ${Object.keys(state.plates!).length} location plate${Object.keys(state.plates!).length === 1 ? "" : "s"}; voices cast.`,
        data: { stage: "casting" },
      });
    }

    const ids = [...Object.values(state.sheets), ...Object.values(state.plates ?? {})].filter((x): x is string => !!x);
    const outcomes = await generationOutcomes(ids);
    if ([...outcomes.values()].some((o) => o.state === "pending")) return { status: "wait", delayMs: POLL_MS, state: state as Record<string, unknown> };
    const failed: string[] = [];
    const firstImage = async (genId: string | null | undefined): Promise<string | null> => {
      if (!genId) return null;
      const o = outcomes.get(genId);
      if (o?.state !== "succeeded") return null;
      return (await getAssets(o.assetIds)).find((a) => a.kind === "image")?.id ?? null;
    };
    const fresh = (await loadProduction(prod.id)) ?? prod;
    const cm = { ...fresh.castMap };
    const lm = { ...fresh.locationMap };
    for (const [key, genId] of Object.entries(state.sheets)) {
      const id = await firstImage(genId);
      if (id) cm[key] = { ...cm[key], sheetAssetId: id };
      else failed.push(bible.characters.find((c) => c.key === key)?.name ?? key);
    }
    for (const [key, genId] of Object.entries(state.plates ?? {})) {
      const id = await firstImage(genId);
      if (id) lm[key] = id;
      else failed.push(bible.locations.find((l) => l.key === key)?.name ?? key);
    }
    await updateProduction(prod.id, { castMap: cm, locationMap: lm });
    await addMessage(prod, {
      kind: "milestone",
      content: `Cast and locations ready${failed.length ? ` (could not draw: ${failed.join(", ")} — continuing from text descriptions)` : ""}.`,
      data: { stage: "casting" },
    });
    return { status: "done" };
  } catch (err) {
    if (isFundingError(err)) {
      await updateProduction(prod.id, { castMap, locationMap });
      await pauseForFunding(prod, err);
      return { status: "fail", error: err.message, retryable: false };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Script
// ---------------------------------------------------------------------------

interface ScriptState {
  steerIds?: string[];
}

export async function runScriptJob(ctx: JobContext<{ episodeId: string }>): Promise<JobOutcome> {
  const episode = await loadEpisode(ctx.payload.episodeId);
  if (!episode) return { status: "done", result: { missing: true } };
  const prod = await loadProduction(episode.productionId);
  if (!active(prod)) return { status: "done", result: { skipped: true } };
  if (!prod.bible) return { status: "fail", error: "No story bible", retryable: false };
  if (episode.script) return { status: "done", result: { existing: true } };
  const state: ScriptState = { ...(ctx.state as ScriptState) };

  await updateEpisode(episode.id, { status: "scripting" });
  const steers = await pendingSteers(prod.id);
  state.steerIds = steers.map((s) => s.id);
  await ctx.saveState(state as Record<string, unknown>);

  // The previous episode may still be in post (render-ahead): use its script as memory.
  let provisional: { title: string; synopsis: string; endHook: string } | null = null;
  if (episode.index > 0 && !prod.memory.episodes.some((e) => e.index === episode.index - 1)) {
    const prev = (await listEpisodes(prod.id)).find((e) => e.index === episode.index - 1);
    if (prev?.script) provisional = { title: prev.script.title, synopsis: prev.script.synopsis, endHook: prev.script.endHook };
  }
  const script = await planEpisode(prod, prod.bible, {
    episodeIndex: episode.index,
    memory: prod.memory,
    steering: steers.map((s) => s.content),
    provisional,
    signal: ctx.signal,
  });

  // Replace any shots from an interrupted earlier attempt.
  await db.transaction(async (tx) => {
    await tx.delete(shots).where(eq(shots.episodeId, episode.id));
    await tx.insert(shots).values(
      script.shots.map((spec, index) => ({
        id: newId("sht"),
        productionId: prod.id,
        episodeId: episode.id,
        userId: prod.userId,
        index,
        sceneIndex: spec.sceneIndex,
        status: "pending" as const,
        spec,
      })),
    );
  });
  await updateEpisode(episode.id, { script, title: script.title, synopsis: script.synopsis, status: "generating" });
  if (steers.length) {
    await markSteersConsumed(steers.map((s) => s.id));
    await addMessage(prod, { kind: "action", content: `Worked your note${steers.length === 1 ? "" : "s"} into episode ${episode.index + 1}: ${steers.map((s) => `"${s.content.slice(0, 120)}"`).join("; ")}.`, data: { episodeId: episode.id, steerIds: steers.map((s) => s.id) } });
  }
  const seconds = script.shots.reduce((a, s) => a + s.durationSec, 0);
  await addMessage(prod, {
    kind: "milestone",
    content: `Episode ${episode.index + 1} written: "${script.title}" — ${script.synopsis} (${script.scenes.length} scene${script.scenes.length === 1 ? "" : "s"}, ${script.shots.length} shots, ~${Math.round(seconds)}s).`,
    data: { episodeId: episode.id, stage: "script" },
  });
  return { status: "done" };
}

// ---------------------------------------------------------------------------
// Re-plan remaining shots
// ---------------------------------------------------------------------------

export async function runReplanJob(ctx: JobContext<{ episodeId: string; messageIds: string[] }>): Promise<JobOutcome> {
  const episode = await loadEpisode(ctx.payload.episodeId);
  if (!episode) return { status: "done" };
  const prod = await loadProduction(episode.productionId);
  if (!active(prod) || !prod.bible) return { status: "done" };
  const all = await listShots(episode.id);
  const busy = await activeJobsByRef(JOB.shot, "shot", all.map((s) => s.id));
  const remaining = all.filter((s) => s.status === "pending" && !busy.has(s.id));
  const notes = (await pendingSteers(prod.id, ["remaining_shots", "current_episode"])).filter((m) => ctx.payload.messageIds.includes(m.id));
  if (!notes.length) return { status: "done" };
  const note = notes.map((n) => n.content).join(" ");
  if (remaining.length) {
    const revised = await replanShots(prod, prod.bible, remaining.map((s) => s.spec), note, ctx.signal);
    for (let i = 0; i < remaining.length; i++) {
      const spec = revised[i];
      if (spec) await updateShot(remaining[i]!.id, { spec, keyframeAssetId: null });
    }
  }
  // With nothing left to re-plan the note stays unconsumed and shapes the next script.
  if (remaining.length) await markSteersConsumed(notes.map((n) => n.id));
  await addMessage(prod, {
    kind: "action",
    content: remaining.length ? `Re-planned ${remaining.length} upcoming shot${remaining.length === 1 ? "" : "s"} of episode ${episode.index + 1} with your note.` : "All shots of this episode are already filmed; your note will shape the next episode.",
    data: { episodeId: episode.id },
  });
  return { status: "done" };
}
