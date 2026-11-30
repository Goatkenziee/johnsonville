import "server-only";
/**
 * Auto-editor: turns an episode's shots + audio into a multi-track Timeline (the same
 * document the browser editor and the FFmpeg renderer use). Decisions:
 *  - picture: shot order, QA trims, warm-up trims on chained shots, shots extended to fit
 *    their dialogue, transitions mapped from the script vocabulary;
 *  - dialogue: one clip per TTS line, J-cuts into dialogue after a cut, L-cuts when a line
 *    outlasts its shot; lipsynced / native-dialogue clips keep their own audio;
 *  - music bed per scene (ducked under dialogue), SFX per shot, subtitles from word
 *    timings, a title card, scene markers.
 * Self-review changes are expressed as an EditPlan and the timeline is rebuilt from it.
 */
import { getModel } from "@/lib/models";
import { getStyle } from "@/lib/director/styles";
import type { EditReview, EpisodeScript, ShotSpec, StoryBible } from "@/lib/director/schema";
import type { AudioClip, SubtitleClip, TextClip, Timeline, Track, TransitionType, VideoClip, ImageClip } from "@/lib/timeline/schema";
import type { AssetRow, ProductionRow, ShotRow } from "@/server/db/schema";

export interface EditPlan {
  /** Shot keys in cut order (default: script order). */
  order?: string[];
  removed?: string[];
  /** Extra trims (ms) on top of QA trims, keyed by shot key. */
  trims?: Record<string, { startMs?: number; endMs?: number }>;
  transitions?: Record<string, ShotSpec["transitionIn"]>;
  musicVolume?: number;
  titleCard?: string | null;
}

export interface MusicCue {
  sceneIndex: number;
  assetId: string;
}

export interface AutoEditInput {
  prod: Pick<ProductionRow, "aspectRatio" | "settings" | "mode">;
  bible: StoryBible;
  script: EpisodeScript;
  episodeIndex: number;
  shots: ShotRow[];
  /** All assets referenced by the shots + music (finals, keyframes, dialogue, sfx, cues). */
  assets: Map<string, AssetRow>;
  music: MusicCue[];
  plan?: EditPlan;
}

const RES_SHORT: Record<string, number> = { "720p": 720, "1080p": 1080, "2160p": 2160 };

export function timelineSize(aspectRatio: string, resolution: string): { width: number; height: number } {
  const [aw, ah] = aspectRatio.split(":").map(Number);
  const short = RES_SHORT[resolution] ?? 1080;
  const ratio = aw && ah ? aw / ah : 16 / 9;
  const even = (n: number) => Math.max(64, Math.round(n / 2) * 2);
  return ratio >= 1 ? { width: even(short * ratio), height: even(short) } : { width: even(short), height: even(short / ratio) };
}

const TRANSITIONS: Record<ShotSpec["transitionIn"], { type: TransitionType; durationMs: number } | null> = {
  cut: null,
  match_cut: null,
  smash_cut: null,
  dissolve: { type: "dissolve", durationMs: 600 },
  fade_from_black: { type: "fade", durationMs: 800 },
  fade_to_black: { type: "fade", durationMs: 700 },
  whip: { type: "whip", durationMs: 300 },
  wipe: { type: "wipeleft", durationMs: 500 },
};

interface Word {
  text: string;
  startMs: number;
  endMs: number;
}

function wordsOf(asset: AssetRow | undefined): Word[] {
  const raw = (asset?.metadata as { words?: unknown } | undefined)?.words;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((w): w is Word => !!w && typeof w === "object" && typeof (w as Word).text === "string" && Number.isFinite((w as Word).startMs) && Number.isFinite((w as Word).endMs))
    .map((w) => ({ text: w.text, startMs: Math.max(0, Math.round(w.startMs)), endMs: Math.max(0, Math.round(w.endMs)) }));
}

/** Group word timings into readable cues (<= 42 chars, <= 3.2 s, break on sentence ends). */
export function cuesFromWords(words: Word[], offsetMs: number, fallback: { text: string; durationMs: number }): Array<{ startMs: number; endMs: number; text: string }> {
  if (!words.length) {
    return fallback.text.trim() ? [{ startMs: offsetMs, endMs: offsetMs + Math.max(800, fallback.durationMs), text: fallback.text.trim() }] : [];
  }
  const cues: Array<{ startMs: number; endMs: number; text: string }> = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    cues.push({ startMs: offsetMs + cur[0]!.startMs, endMs: offsetMs + cur.at(-1)!.endMs + 150, text: cur.map((w) => w.text).join(" ") });
    cur = [];
  };
  for (const w of words) {
    const len = [...cur, w].map((x) => x.text).join(" ").length;
    if (cur.length && (len > 42 || w.endMs - cur[0]!.startMs > 3200)) flush();
    cur.push(w);
    if (/[.!?…]["')\]]*$/.test(w.text)) flush();
  }
  flush();
  // Never overlap consecutive cues.
  for (let i = 1; i < cues.length; i++) if (cues[i]!.startMs < cues[i - 1]!.endMs) cues[i - 1]!.endMs = cues[i]!.startMs;
  return cues.filter((c) => c.endMs > c.startMs);
}

/** How a shot carries its dialogue. */
export function dialogueMode(shot: ShotRow, assets: Map<string, AssetRow>): "tts" | "lipsync" | "native" | "none" {
  if (!shot.spec.dialogue.length) return "none";
  const final = shot.finalAssetId ? assets.get(shot.finalAssetId) : undefined;
  if (final && shot.finalAssetId !== shot.clipAssetId && (final.metadata as { taskKind?: string }).taskKind === "lipsync") return "lipsync";
  if (shot.dialogueAssetIds.length) return "tts";
  const model = shot.modelId ? getModel(shot.modelId) : undefined;
  return model?.capabilities.nativeDialogue ? "native" : "none";
}

/** Ken Burns moves cycled across consecutive stills so the slow edit never feels static. */
const STILL_MOTIONS: ImageClip["motion"][] = ["zoom_in", "pan_right", "zoom_out", "pan_left", "pan_up"];

const LEAD_MS = 300;
const GAP_MS = 250;
const TAIL_MS = 300;
const J_CUT_MS = 350;

export function autoEdit(input: AutoEditInput): Timeline {
  const { prod, bible, script, shots, assets } = input;
  const plan = input.plan ?? {};
  const { width, height } = timelineSize(prod.aspectRatio, prod.settings.render.resolution);
  const fps = prod.settings.render.fps;
  const removed = new Set(plan.removed ?? []);
  const byKey = new Map(shots.map((s) => [s.spec.key, s]));
  const order = (plan.order?.length ? plan.order : shots.map((s) => s.spec.key)).filter((k) => byKey.has(k) && !removed.has(k));
  for (const s of shots) if (!order.includes(s.spec.key) && !removed.has(s.spec.key)) order.push(s.spec.key);
  const nameOf = (key: string) => bible.characters.find((c) => c.key === key)?.name ?? key;
  const style = getStyle(prod.settings.styleId);
  const stills = style?.pipeline.mode === "stills";

  const video: Array<VideoClip | ImageClip> = [];
  const dialogue: AudioClip[] = [];
  const sfx: AudioClip[] = [];
  const subs: SubtitleClip[] = [];
  const sceneSpans = new Map<number, { start: number; end: number }>();
  let t = 0;
  let lastDialogueEnd = 0;
  let first = true;

  for (const key of order) {
    const shot = byKey.get(key)!;
    const spec = shot.spec;
    const final = shot.finalAssetId ? assets.get(shot.finalAssetId) : undefined;
    const transitionKind = plan.transitions?.[key] ?? spec.transitionIn;
    const transition = first ? (TRANSITIONS[transitionKind] ?? TRANSITIONS.fade_from_black) : TRANSITIONS[transitionKind];
    const mode = dialogueMode(shot, assets);
    const lines = mode === "tts" ? shot.dialogueAssetIds.map((id) => assets.get(id)).filter((a): a is AssetRow => !!a) : [];
    const dialogueNeedMs = lines.length ? LEAD_MS + lines.reduce((a, l) => a + (l.durationMs ?? 1500), 0) + GAP_MS * (lines.length - 1) + TAIL_MS : 0;
    const plannedMs = Math.round(spec.durationSec * 1000);
    const start = t;

    if (shot.status === "ready" && final && final.kind === "video") {
      const total = shot.durationMs ?? final.durationMs ?? plannedMs;
      const extra = plan.trims?.[key];
      const warmup = spec.continuity.fromPreviousShot && mode !== "lipsync" ? 250 : 0;
      const inMs = Math.max(0, Math.min(total - 500, (shot.trimInMs ?? 0) + warmup + (extra?.startMs ?? 0)));
      const maxOut = Math.max(inMs + 500, (shot.trimOutMs ?? total) - (extra?.endMs ?? 0));
      const available = maxOut - inMs;
      const want = mode === "lipsync" ? available : Math.max(plannedMs - (extra?.startMs ?? 0) - (extra?.endMs ?? 0), dialogueNeedMs);
      const len = Math.max(Math.min(available, 1000), Math.min(available, want));
      video.push({
        id: `v-${key}`,
        type: "video",
        startMs: start,
        label: key,
        shotId: shot.id,
        assetId: final.id,
        inMs,
        outMs: inMs + len,
        speed: 1,
        // Lipsynced / native-dialogue clips carry the dialogue; otherwise the clip's own
        // audio is a quiet bed under our SFX + music.
        volume: mode === "lipsync" || mode === "native" ? 1 : shot.sfxAssetIds.length ? 0.35 : 0.7,
        useSourceAudio: true,
        fit: "cover",
        ...(transition ? { transitionIn: transition } : {}),
      });
      t += len;
    } else {
      // Stills styles: the keyframe is the shot (Ken Burns move timed to its narration).
      // Failed video shot: cover with its keyframe as a slow push-in, or drop it.
      const still = shot.keyframeAssetId ? assets.get(shot.keyframeAssetId) : undefined;
      if (!still) continue;
      const len = Math.max(plannedMs, dialogueNeedMs, shot.status === "ready" ? (shot.durationMs ?? 0) : 0, 1000);
      const motion = stills ? STILL_MOTIONS[video.length % STILL_MOTIONS.length]! : "zoom_in";
      const stillTransition = transition ?? (stills && !first && style?.pipeline.cutRhythm === "slow" ? { type: "dissolve" as const, durationMs: 700 } : null);
      video.push({ id: `i-${key}`, type: "image", startMs: start, label: key, shotId: shot.id, assetId: still.id, durationMs: len, fit: "cover", motion, ...(stillTransition ? { transitionIn: stillTransition } : {}) });
      t += len;
    }
    first = false;
    const end = t;
    const span = sceneSpans.get(spec.sceneIndex);
    sceneSpans.set(spec.sceneIndex, span ? { start: Math.min(span.start, start), end: Math.max(span.end, end) } : { start, end });

    // Dialogue.
    if (mode === "tts") {
      // J-cut: the first line leads the picture cut when the previous shot is quiet.
      const jcut = start > 0 && !transition && start - lastDialogueEnd > J_CUT_MS + 300;
      let at = jcut ? start - J_CUT_MS : start + LEAD_MS;
      lines.forEach((asset, i) => {
        const dur = Math.max(200, asset.durationMs ?? 1500);
        const line = spec.dialogue[i];
        dialogue.push({ id: `d-${key}-${i}`, type: "audio", startMs: at, label: line ? `${nameOf(line.characterKey)}: ${line.line}` : key, shotId: shot.id, assetId: asset.id, inMs: 0, outMs: dur, volume: 1, fadeInMs: 0, fadeOutMs: 40, role: "dialogue" });
        if (line) {
          for (const cue of cuesFromWords(wordsOf(asset), at, { text: line.line, durationMs: dur })) {
            subs.push({ id: `sub-${key}-${i}-${subs.length}`, type: "subtitle", startMs: cue.startMs, endMs: cue.endMs, text: cue.text, speaker: nameOf(line.characterKey), shotId: shot.id });
          }
        }
        at += dur + GAP_MS; // a long final line simply runs over the next shot (L-cut)
        lastDialogueEnd = at - GAP_MS;
      });
    } else if (mode === "lipsync" || mode === "native") {
      // Dialogue is inside the clip: subtitles from TTS word timings when known, else paced text.
      const ttsAssets = shot.dialogueAssetIds.map((id) => assets.get(id));
      let at = start + (mode === "native" ? LEAD_MS : 0);
      spec.dialogue.forEach((line, i) => {
        const asset = ttsAssets[i];
        const dur = asset?.durationMs ?? Math.max(900, Math.round((line.line.length / 14) * 1000));
        for (const cue of cuesFromWords(wordsOf(asset), at, { text: line.line, durationMs: dur })) {
          const endMs = Math.min(cue.endMs, end + 1500);
          if (endMs > cue.startMs) subs.push({ id: `sub-${key}-${i}-${subs.length}`, type: "subtitle", startMs: cue.startMs, endMs, text: cue.text, speaker: nameOf(line.characterKey), shotId: shot.id });
        }
        at += dur + (mode === "lipsync" ? 250 : GAP_MS);
      });
      lastDialogueEnd = Math.max(lastDialogueEnd, at);
    }

    // SFX bed for the shot.
    for (const [i, id] of shot.sfxAssetIds.entries()) {
      const a = assets.get(id);
      if (!a) continue;
      const len = Math.min(a.durationMs ?? end - start, end - start);
      if (len < 200) continue;
      sfx.push({ id: `fx-${key}-${i}`, type: "audio", startMs: start, label: spec.sfx.join(", ") || "sfx", shotId: shot.id, assetId: a.id, inMs: 0, outMs: len, volume: 0.55, fadeInMs: 80, fadeOutMs: 300, role: "sfx" });
    }
  }

  // Music: one cue per scene (or one cue stretched across scenes without their own).
  const music: AudioClip[] = [];
  const musicVolume = plan.musicVolume ?? 0.35;
  if (prod.settings.audio.music && input.music.length) {
    const scenes = [...sceneSpans.entries()].sort((a, b) => a[1].start - b[1].start);
    scenes.forEach(([sceneIndex, span], i) => {
      const cue = input.music.find((m) => m.sceneIndex === sceneIndex) ?? (input.music.length === 1 ? input.music[0] : undefined);
      const a = cue ? assets.get(cue.assetId) : undefined;
      if (!a) return;
      const prev = music.at(-1);
      // A single shared cue continues across scenes instead of restarting.
      if (prev && prev.assetId === a.id) {
        const extended = Math.min(a.durationMs ?? span.end - prev.startMs, span.end - prev.startMs);
        prev.outMs = Math.max(prev.outMs, prev.inMs + extended);
        return;
      }
      const len = Math.min(a.durationMs ?? span.end - span.start, span.end - span.start + (i === scenes.length - 1 ? 0 : 400));
      if (len < 500) return;
      music.push({ id: `m-${sceneIndex}`, type: "audio", startMs: span.start, label: `Music · scene ${sceneIndex + 1}`, assetId: a.id, inMs: 0, outMs: len, volume: musicVolume, fadeInMs: i === 0 ? 1200 : 600, fadeOutMs: 1000, role: "music" });
    });
  }

  // Title card over the opening shot.
  const text: TextClip[] = [];
  const titleText = plan.titleCard === null ? null : (plan.titleCard ?? script.titleCard ?? (input.episodeIndex === 0 ? bible.title : `${script.title}`));
  if (prod.settings.render.titleCards && titleText && video.length) {
    const firstLen = Math.min(3500, Math.max(1500, (video[0]!.type === "video" ? video[0]!.outMs - video[0]!.inMs : video[0]!.durationMs) - 300));
    const style = prod.mode === "one_shot" || input.episodeIndex === 0 ? "title" : "chapter";
    text.push({ id: "title", type: "text", startMs: 400, endMs: 400 + firstLen, text: prod.mode !== "one_shot" && input.episodeIndex > 0 ? `Episode ${input.episodeIndex + 1} · ${titleText}` : titleText, style, position: "center" });
  }

  const tracks: Track[] = [
    { id: "video", type: "video", name: "Picture", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: video },
    { id: "dialogue", type: "audio", name: "Dialogue", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: dialogue },
    { id: "music", type: "audio", name: "Music", muted: false, locked: false, volume: 1, duckUnderDialogue: true, clips: music },
    { id: "sfx", type: "audio", name: "Effects", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: sfx },
    { id: "subtitles", type: "subtitle", name: "Subtitles", muted: !prod.settings.audio.subtitles, locked: false, volume: 1, duckUnderDialogue: false, clips: prod.settings.audio.subtitles ? subs : [] },
    { id: "titles", type: "text", name: "Titles", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: text },
  ];
  const markers = [...sceneSpans.entries()]
    .sort((a, b) => a[1].start - b[1].start)
    .map(([idx, span]) => ({ atMs: span.start, label: script.scenes[idx]?.heading ?? `Scene ${idx + 1}` }));
  return { version: 1, width, height, fps, background: "#000000", tracks, markers };
}

/** Swap regenerated shots' media into an existing (possibly user-edited) timeline. */
export function swapShotClips(timeline: Timeline, shots: ShotRow[]): { timeline: Timeline; changed: number } {
  const byId = new Map(shots.map((s) => [s.id, s]));
  let changed = 0;
  const tracks = timeline.tracks.map((track) => ({
    ...track,
    clips: track.clips.map((clip): Track["clips"][number] => {
      if (clip.type === "image" && clip.shotId) {
        const shot = byId.get(clip.shotId);
        if (!shot?.finalAssetId || shot.status !== "ready" || shot.finalAssetId === clip.assetId) return clip;
        changed++;
        // Stills shot redrawn: swap the still. Covered (failed) video shot now filmed: a video clip.
        if (shot.finalAssetId === shot.keyframeAssetId) return { ...clip, assetId: shot.finalAssetId };
        const total = shot.durationMs ?? clip.durationMs;
        const inMs = Math.max(0, Math.min(shot.trimInMs ?? 0, total - 500));
        return { id: clip.id, type: "video", startMs: clip.startMs, label: clip.label, shotId: clip.shotId, assetId: shot.finalAssetId, inMs, outMs: Math.min(total, inMs + clip.durationMs), speed: 1, volume: 0.7, useSourceAudio: true, fit: clip.fit, ...(clip.transitionIn ? { transitionIn: clip.transitionIn } : {}), ...(clip.color ? { color: clip.color } : {}) };
      }
      if (clip.type !== "video" || !clip.shotId) return clip;
      const shot = byId.get(clip.shotId);
      if (!shot?.finalAssetId || shot.status !== "ready" || shot.finalAssetId === clip.assetId) return clip;
      const total = shot.durationMs ?? clip.outMs;
      const len = clip.outMs - clip.inMs;
      const inMs = Math.max(0, Math.min(shot.trimInMs ?? 0, total - 500));
      changed++;
      return { ...clip, assetId: shot.finalAssetId, inMs, outMs: Math.min(total, inMs + len) };
    }),
  }));
  return { timeline: { ...timeline, tracks }, changed };
}

/** Fold an EditReview's changes into the plan; returns shot keys to regenerate. */
export function applyReview(
  plan: EditPlan,
  review: EditReview,
  keys: string[],
): { plan: EditPlan; regenerate: Array<{ shotKey: string; revisedVideoPrompt?: string }> } {
  const next: EditPlan = { ...plan, trims: { ...(plan.trims ?? {}) }, transitions: { ...(plan.transitions ?? {}) }, removed: [...(plan.removed ?? [])], order: [...(plan.order?.length ? plan.order : keys)] };
  const regenerate: Array<{ shotKey: string; revisedVideoPrompt?: string }> = [];
  const known = new Set(keys);
  for (const ch of review.changes) {
    const k = ch.shotKey;
    if (ch.type !== "music_volume" && ch.type !== "title_card" && (!k || !known.has(k))) continue;
    switch (ch.type) {
      case "trim": {
        const cur = next.trims![k!] ?? {};
        next.trims![k!] = {
          startMs: Math.min(4000, (cur.startMs ?? 0) + Math.max(0, Math.round((ch.trimStartSec ?? 0) * 1000))),
          endMs: Math.min(4000, (cur.endMs ?? 0) + Math.max(0, Math.round((ch.trimEndSec ?? 0) * 1000))),
        };
        break;
      }
      case "remove_shot":
        // Never remove so much that the episode collapses.
        if (next.removed!.length < Math.floor(keys.length / 3)) next.removed!.push(k!);
        break;
      case "reorder": {
        if (ch.newIndex === undefined) break;
        const order = next.order!.filter((x) => x !== k);
        order.splice(Math.max(0, Math.min(order.length, ch.newIndex)), 0, k!);
        next.order = order;
        break;
      }
      case "transition":
        if (ch.transition) next.transitions![k!] = ch.transition;
        break;
      case "music_volume":
        if (ch.value !== undefined) next.musicVolume = Math.max(0, Math.min(1, ch.value));
        break;
      case "title_card":
        next.titleCard = ch.text?.trim() || null;
        break;
      case "regenerate_shot":
        if (regenerate.length < 2) regenerate.push({ shotKey: k!, revisedVideoPrompt: ch.revisedVideoPrompt });
        break;
    }
  }
  return { plan: next, regenerate };
}

/** Compact text EDL for the editor critic. */
export function describeTimeline(timeline: Timeline, shots: ShotRow[]): string {
  const byId = new Map(shots.map((s) => [s.id, s]));
  const lines: string[] = [];
  const pic = timeline.tracks.find((t) => t.id === "video")?.clips ?? [];
  for (const c of pic) {
    if (c.type !== "video" && c.type !== "image") continue;
    const shot = c.shotId ? byId.get(c.shotId) : undefined;
    const dur = c.type === "video" ? c.outMs - c.inMs : c.durationMs;
    const tr = c.transitionIn ? `${c.transitionIn.type} ${c.transitionIn.durationMs}ms` : "cut";
    const qa = shot?.qa.at(-1);
    lines.push(
      `${(c.startMs / 1000).toFixed(2)}s ${c.label ?? "?"} [${tr}] ${(dur / 1000).toFixed(2)}s${c.type === "image" ? (shot?.status === "ready" ? " (still)" : " (STILL: shot failed)") : ""} — ${shot?.spec.action ?? ""}${shot?.spec.dialogue.length ? ` | dialogue: ${shot.spec.dialogue.map((d) => `"${d.line}"`).join(" ")}` : ""}${qa ? ` | QA ${qa.score.toFixed(1)}` : ""}`,
    );
  }
  const music = timeline.tracks.find((t) => t.id === "music")?.clips.length ?? 0;
  lines.push(`Music cues: ${music}. Total length ${(pic.reduce((m, c) => Math.max(m, c.startMs + (c.type === "video" ? c.outMs - c.inMs : c.type === "image" ? c.durationMs : 0)), 0) / 1000).toFixed(1)}s.`);
  return lines.join("\n");
}
