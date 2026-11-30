import "server-only";
/** Compact text context of a production for the Director chat (Claude prompt + get_production_state). */
import type { EpisodeRow, ProductionRow, ShotRow } from "@/server/db/schema";
import { getTimelineById } from "@/server/editor";
import { getStyle } from "@/lib/director/styles";
import { timelineDurationMs } from "@/lib/timeline/schema";
import { episodeProgress } from "../dto";
import { describeTimeline } from "../edit";
import { listEpisodes, listMessages, listShots } from "../store";

/** The episode a chat request is about: explicit (1-based) number, else the latest one with a cut, else the newest. */
export function pickEpisode(eps: EpisodeRow[], episodeNumber?: number | null): EpisodeRow | null {
  if (episodeNumber !== undefined && episodeNumber !== null) return eps.find((e) => e.index === Math.round(episodeNumber) - 1) ?? null;
  const cut = [...eps].reverse().find((e) => e.timelineId && (e.status === "published" || e.status === "rendering" || e.status === "editing"));
  return cut ?? eps.at(-1) ?? null;
}

function shotLine(s: ShotRow, n: number): string {
  const d = s.spec.dialogue.length ? ` | ${s.spec.dialogue.map((l) => `${l.characterKey}: "${l.line.slice(0, 80)}"`).join(" ")}` : "";
  return `  shot ${n} [${s.spec.key}] scene ${s.spec.sceneIndex + 1} · ${s.status} · ${((s.durationMs ?? s.spec.durationSec * 1000) / 1000).toFixed(1)}s · ${s.modelId ?? "-"} — ${s.spec.action.slice(0, 140)}${d}`;
}

export async function productionContext(prod: ProductionRow, opts: { episodeNumber?: number | null; includeChat?: boolean } = {}): Promise<string> {
  const eps = await listEpisodes(prod.id);
  const style = getStyle(prod.settings.styleId);
  const bible = prod.bible;
  const lines: string[] = [];
  lines.push(`PRODUCTION "${prod.title}" (${prod.id}) — status ${prod.status}${prod.statusMessage ? ` (${prod.statusMessage})` : ""}`);
  lines.push(
    `Mode ${prod.mode}${prod.maxEpisodes ? `, max ${prod.maxEpisodes} episodes` : ""}; target ${prod.targetEpisodeSeconds}s per episode; ${prod.aspectRatio}; quality ${prod.qualityTier}; style ${style ? `${style.id} (${style.name}, ${style.pipeline.mode} pipeline)` : "none"}${prod.style ? `; extra style "${prod.style}"` : ""}.`,
  );
  lines.push(`Credits spent ${prod.spentCredits}${prod.budgetCredits !== null ? ` of budget ${prod.budgetCredits}` : ""}. Captions burned: ${prod.settings.render.burnSubtitles}. Subtitles: ${prod.settings.audio.subtitles}.`);
  if (bible) {
    lines.push(`Story: ${bible.logline} Genre ${bible.genre}; tone ${bible.tone}.`);
    lines.push(`Cast: ${bible.characters.map((c) => `${c.name} [key ${c.key}] (${c.role}; voice ${prod.settings.voiceOverrides[c.key] ?? prod.castMap[c.key]?.voiceId ?? "auto"})`).join("; ") || "none"}.`);
    lines.push(`Locations: ${bible.locations.map((l) => `${l.name} [${l.key}]`).join("; ")}.`);
    lines.push(`Music: ${bible.music.style}; ${bible.music.instrumentation}; mood ${bible.music.mood}${bible.music.tempoBpm ? `; ${bible.music.tempoBpm} BPM` : ""}.`);
  } else lines.push("The story bible is still being written.");
  lines.push(`EPISODES (${eps.length}):`);
  const shotsByEp = new Map<string, ShotRow[]>();
  for (const e of eps.slice(-6)) {
    const shots = await listShots(e.id);
    shotsByEp.set(e.id, shots);
    const p = episodeProgress(e, shots, prod.targetEpisodeSeconds);
    lines.push(`  Episode ${e.index + 1}${e.title ? ` "${e.title}"` : ""}: ${e.status} — ${p.stage}, ${Math.round(p.progress * 100)}%, ${p.producedSeconds}s of ${p.targetSeconds}s${e.timelineId ? ", has a cut" : ""}`);
  }
  const focus = pickEpisode(eps, opts.episodeNumber);
  if (focus) {
    const shots = (shotsByEp.get(focus.id) ?? (await listShots(focus.id))).filter((s) => s.status !== "skipped");
    lines.push(`FOCUS: episode ${focus.index + 1} shots (number = order in the script):`);
    shots.forEach((s, i) => lines.push(shotLine(s, i + 1)));
    if (focus.timelineId) {
      const tl = await getTimelineById(focus.timelineId);
      if (tl) {
        lines.push(`CURRENT CUT (timeline v${tl.version}, ${(timelineDurationMs(tl.data) / 1000).toFixed(1)}s; picture order — "shot N" in edit_episode means position N here):`);
        lines.push(
          describeTimeline(tl.data, shots)
            .split("\n")
            .map((l, i, arr) => (i < arr.length - 1 ? `  ${i + 1}. ${l}` : `  ${l}`))
            .join("\n"),
        );
      }
    }
  }
  if (opts.includeChat) {
    const recent = (await listMessages(prod.id, 40)).filter((m) => m.kind === "chat" || m.kind === "steer").slice(-12);
    if (recent.length) {
      lines.push("RECENT CHAT:");
      for (const m of recent) lines.push(`  ${m.role === "user" ? "User" : "Director"}: ${m.content.slice(0, 300)}`);
    }
  }
  return lines.join("\n");
}
