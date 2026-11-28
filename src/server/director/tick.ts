import "server-only";
/**
 * `director.tick`: the per-production orchestrator (one re-entrant job, dedupe key
 * `director:<productionId>`). Each run inspects the database, advances every active
 * episode one stage, fans out child jobs and waits; children wake it when they finish.
 *
 * Child jobs of a logical step use dedupe keys `director:<prod>:<step>:<run>`; the run
 * counter lives in this job's state, so a crash replays the same child instead of
 * duplicating it, and a deliberate re-run (retry, director's cut) bumps the counter.
 */
import type { EpisodeRow, JobRow, ProductionRow, ShotRow } from "@/server/db/schema";
import { endStream } from "@/server/editor";
import { enqueue, type JobContext, type JobOutcome } from "@/server/jobs";
import { JOB } from "./lifecycle";
import { enqueueShotJob } from "./post";
import {
  activeJobsByRef,
  addMessage,
  computeSpentCredits,
  ensureEpisode,
  hasApproval,
  jobByDedupeKey,
  listEpisodes,
  listShots,
  loadProduction,
  setProductionStatus,
  updateEpisode,
  updateProduction,
} from "./store";

interface TickState {
  runs?: Record<string, number>;
  announced?: string[];
  [k: string]: unknown;
}

const ACTIVE_WAIT_MS = 4_000;
const IDLE_WAIT_MS = 60_000;
const MAX_STEP_RUNS = 3;
const TERMINAL_SHOT: ShotRow["status"][] = ["ready", "failed", "skipped"];

type StepResult = { state: "pending" } | { state: "done"; job: JobRow } | { state: "failed"; error: string };

class Tick {
  state: TickState;
  constructor(
    public ctx: JobContext<{ productionId: string }>,
    public prod: ProductionRow,
  ) {
    this.state = { runs: {}, announced: [], ...(ctx.state as TickState) };
  }

  get runs(): Record<string, number> {
    return (this.state.runs ??= {});
  }
  key(name: string): string {
    return `director:${this.prod.id}:${name}:${this.runs[name] ?? 1}`;
  }
  async announce(id: string, msg: Parameters<typeof addMessage>[1]): Promise<void> {
    const list = (this.state.announced ??= []);
    if (list.includes(id)) return;
    list.push(id);
    await addMessage(this.prod, msg);
  }

  /** Ensure the child job for the step's current run; report its state. */
  async step(name: string, type: string, payload: Record<string, unknown>, ref: { refType: string; refId: string }, opts: { heavy?: boolean } = {}): Promise<StepResult> {
    void opts;
    const job = await enqueue(type, payload, {
      userId: this.prod.userId,
      parentJobId: this.ctx.job.id,
      refType: ref.refType,
      refId: ref.refId,
      dedupeKey: this.key(name),
      maxAttempts: 3,
      priority: 4,
    });
    if (job.status === "succeeded") return { state: "done", job };
    if (job.status === "failed" || job.status === "canceled") return { state: "failed", error: job.error ?? `${type} ${job.status}` };
    return { state: "pending" };
  }

  /** Bump a step's run counter when its current run has a job (start a fresh run). */
  async rerun(name: string): Promise<void> {
    const existing = await jobByDedupeKey(this.key(name));
    if (existing) this.runs[name] = (this.runs[name] ?? 1) + 1;
    await this.ctx.saveState(this.state);
  }

  /** Retry a failed step up to MAX_STEP_RUNS times; false when out of retries. */
  async retry(name: string, error: string, label: string): Promise<boolean> {
    if ((this.runs[name] ?? 1) >= MAX_STEP_RUNS) return false;
    await this.rerun(name);
    await addMessage(this.prod, { kind: "action", content: `${label} hit a problem (${error.slice(0, 200)}); trying again.` });
    return true;
  }

  needsApproval(cp: "bible" | "storyboard" | "cut"): boolean {
    const c = this.prod.settings.checkpoints;
    const flag = cp === "bible" ? c.approveBible : cp === "storyboard" ? c.approveStoryboard : c.approveCut;
    return flag || !this.prod.autoApprove;
  }

  async requestApproval(cp: "bible" | "storyboard" | "cut", episode: EpisodeRow | null, content: string): Promise<JobOutcome> {
    await setProductionStatus(this.prod.id, "awaiting_approval", content, { pendingApproval: cp, currentEpisode: episode?.index ?? this.prod.currentEpisode });
    await this.announce(`approval:${cp}:${episode?.index ?? "-"}`, { kind: "approval", content, data: { checkpoint: cp, episodeIndex: episode?.index ?? null } });
    return this.wait(IDLE_WAIT_MS);
  }

  wait(ms = ACTIVE_WAIT_MS): JobOutcome {
    return { status: "wait", delayMs: ms, state: this.state };
  }

  maxEpisodes(): number {
    const p = this.prod;
    if (p.mode === "one_shot") return 1;
    if (p.mode === "series") return Math.max(1, p.maxEpisodes ?? p.bible?.seriesArc.plannedEpisodes ?? 3);
    return p.maxEpisodes ?? Number.POSITIVE_INFINITY;
  }
}

async function failProduction(t: Tick, error: string): Promise<JobOutcome> {
  await setProductionStatus(t.prod.id, "failed", error, { lastError: error, pendingApproval: null });
  await addMessage(t.prod, { kind: "error", content: `Production stopped: ${error}` });
  await endStream(t.prod.id).catch(() => {});
  return { status: "done", result: { failed: error } };
}

async function complete(t: Tick, reason: string): Promise<JobOutcome> {
  await endStream(t.prod.id).catch((err) => console.warn("[director] endStream failed:", err instanceof Error ? err.message : err));
  await setProductionStatus(t.prod.id, "completed", reason, { pendingApproval: null });
  await addMessage(t.prod, { kind: "milestone", content: reason });
  return { status: "done", result: { completed: true } };
}

/** Advance one episode; returns a status label for the production or an early outcome. */
async function advanceEpisode(
  t: Tick,
  ep: EpisodeRow,
  slots: { free: number },
): Promise<{ stage: ProductionRow["status"]; message: string } | { outcome: JobOutcome } | { failed: string } | null> {
  const prod = t.prod;
  const n = ep.index + 1;
  // 1. Script
  if (!ep.script) {
    const r = await t.step(`script:${ep.id}`, JOB.script, { episodeId: ep.id }, { refType: "episode", refId: ep.id });
    if (r.state === "failed") {
      if (await t.retry(`script:${ep.id}`, r.error, `Writing episode ${n}`)) return { stage: "producing", message: `Rewriting episode ${n}` };
      return { failed: `the script for episode ${n} could not be written (${r.error})` };
    }
    return { stage: "producing", message: `Writing episode ${n}` };
  }
  const shots = await listShots(ep.id);
  // 2. Shots (+ music in parallel)
  if (ep.status === "planned" || ep.status === "scripting" || ep.status === "storyboarding" || ep.status === "generating" || ep.status === "audio") {
    let music: StepResult | null = null;
    if (prod.settings.audio.music) music = await t.step(`music:${ep.id}`, JOB.music, { episodeId: ep.id }, { refType: "episode", refId: ep.id });
    const busy = await activeJobsByRef(JOB.shot, "shot", shots.map((s) => s.id));

    if (t.needsApproval("storyboard") && !(await hasApproval(prod.id, "storyboard", ep.index))) {
      const missing = shots.filter((s) => !s.keyframeAssetId && !TERMINAL_SHOT.includes(s.status));
      for (const s of missing) {
        if (busy.has(s.id) || slots.free <= 0) continue;
        await enqueueShotJob(s, { parentJobId: t.ctx.job.id, phase: "keyframe" });
        slots.free--;
      }
      if (missing.length || shots.some((s) => busy.has(s.id))) return { stage: "producing", message: `Storyboarding episode ${n}: ${shots.length - missing.length}/${shots.length} keyframes` };
      return { outcome: await t.requestApproval("storyboard", ep, `Storyboard for episode ${n} is ready (${shots.length} keyframes). Approve it to start filming.`) };
    }

    for (const s of shots) {
      if (TERMINAL_SHOT.includes(s.status) || busy.has(s.id)) continue;
      if (s.spec.continuity.fromPreviousShot) {
        const prev = shots.find((p) => p.index === s.index - 1);
        if (prev && !TERMINAL_SHOT.includes(prev.status)) continue; // chained: wait for its last frame
      }
      if (slots.free <= 0) break;
      await enqueueShotJob(s, { parentJobId: t.ctx.job.id });
      busy.add(s.id);
      slots.free--;
    }
    const done = shots.filter((s) => TERMINAL_SHOT.includes(s.status)).length;
    const musicDone = !music || music.state !== "pending";
    if (done < shots.length || !musicDone || shots.some((s) => busy.has(s.id))) {
      if (ep.status !== "generating") await updateEpisode(ep.id, { status: "generating" });
      return { stage: "producing", message: `Filming episode ${n}: ${done}/${shots.length} shots ready` };
    }
    const failed = shots.filter((s) => s.status === "failed").length;
    if (failed === shots.length) return { failed: `every shot of episode ${n} failed` };
    await t.announce(`shots:${ep.id}:${t.runs[`edit:${ep.id}`] ?? 1}`, {
      kind: "milestone",
      content: `All ${shots.length} shots of episode ${n} are in the can${failed ? ` (${failed} could not be filmed and will be covered)` : ""}. Cutting now.`,
      data: { episodeId: ep.id },
    });
    // Transition to editing: a new cut when an earlier edit run exists (director's cut).
    await t.rerun(`edit:${ep.id}`);
    await updateEpisode(ep.id, { status: "editing" });
    ep = { ...ep, status: "editing" };
  }
  // 3. Edit
  if (ep.status === "editing") {
    const musicJob = await jobByDedupeKey(t.key(`music:${ep.id}`));
    const cut = t.runs[`edit:${ep.id}`] ?? 1;
    const r = await t.step(`edit:${ep.id}`, JOB.edit, { episodeId: ep.id, cut, musicJobId: musicJob?.id ?? null }, { refType: "episode", refId: ep.id });
    if (r.state === "pending") return { stage: "editing", message: `Editing episode ${n}` };
    if (r.state === "failed") {
      if (await t.retry(`edit:${ep.id}`, r.error, `Editing episode ${n}`)) return { stage: "editing", message: `Re-editing episode ${n}` };
      return { failed: `episode ${n} could not be edited (${r.error})` };
    }
    if (t.needsApproval("cut") && !(await hasApproval(prod.id, "cut", ep.index))) {
      return { outcome: await t.requestApproval("cut", ep, `The cut of episode ${n} is ready for review. Approve it to render and publish, or adjust it in the editor first.`) };
    }
    await t.rerun(`publish:${ep.id}`);
    await updateEpisode(ep.id, { status: "rendering" });
    ep = { ...ep, status: "rendering" };
  }
  // 4. Render + publish
  if (ep.status === "rendering") {
    const cut = t.runs[`edit:${ep.id}`] ?? 1;
    const r = await t.step(`publish:${ep.id}`, JOB.publish, { episodeId: ep.id, cut }, { refType: "episode", refId: ep.id });
    if (r.state === "pending") return { stage: "publishing", message: `Rendering and publishing episode ${n}` };
    if (r.state === "failed") {
      if (await t.retry(`publish:${ep.id}`, r.error, `Publishing episode ${n}`)) return { stage: "publishing", message: `Retrying publish of episode ${n}` };
      return { failed: `episode ${n} could not be published (${r.error})` };
    }
    return null; // the publish job marked it published
  }
  return null;
}

export async function runTickJob(ctx: JobContext<{ productionId: string }>): Promise<JobOutcome> {
  let prod = await loadProduction(ctx.payload.productionId);
  if (!prod) return { status: "done", result: { missing: true } };
  if (prod.status === "completed" || prod.status === "stopped" || prod.status === "failed") return { status: "done", result: { status: prod.status } };
  const t = new Tick(ctx, prod);

  const spent = await computeSpentCredits(prod.id);
  if (spent !== prod.spentCredits) {
    prod = (await updateProduction(prod.id, { spentCredits: spent })) ?? prod;
    t.prod = prod;
  }
  // Paused: no new child jobs; running ones finish and wake us, resume kicks us.
  if (prod.status === "paused") return t.wait(IDLE_WAIT_MS);
  if (prod.status === "awaiting_approval" && prod.pendingApproval) return t.wait(IDLE_WAIT_MS);

  // Bible
  if (!prod.bible) {
    await setProductionStatus(prod.id, "planning", "Writing the story bible");
    const r = await t.step("bible", JOB.bible, { productionId: prod.id }, { refType: "production", refId: prod.id });
    if (r.state === "pending") return t.wait();
    if (r.state === "failed") {
      if (await t.retry("bible", r.error, "Writing the story bible")) return t.wait(1_000);
      return failProduction(t, `the story bible could not be written (${r.error})`);
    }
    prod = (await loadProduction(prod.id))!;
    t.prod = prod;
    if (!prod.bible) return failProduction(t, "the story bible is missing after planning");
  }
  if (t.needsApproval("bible") && !(await hasApproval(prod.id, "bible", null))) {
    return t.requestApproval("bible", null, `The story bible for "${prod.bible.title}" is ready. Review the cast, look and premise, then approve to start casting.`);
  }

  // Casting
  const cast = await t.step("cast", JOB.cast, { productionId: prod.id }, { refType: "production", refId: prod.id });
  if (cast.state !== "done") {
    if (cast.state === "failed") {
      const reloaded = await loadProduction(prod.id);
      // Out of credits mid-casting: the cast job paused us; resume re-runs casting.
      if (reloaded?.status === "paused") {
        await t.rerun("cast");
        return t.wait(IDLE_WAIT_MS);
      }
      if (await t.retry("cast", cast.error, "Casting")) return t.wait(1_000);
      return failProduction(t, `casting failed (${cast.error})`);
    }
    await setProductionStatus(prod.id, "casting", "Casting characters and building locations");
    return t.wait();
  }
  prod = (await loadProduction(prod.id))!;
  t.prod = prod;
  if (prod.status === "stopped" || prod.status === "completed") return { status: "done" };

  // Episodes
  let episodes = await listEpisodes(prod.id);
  if (!episodes.length) episodes = [await ensureEpisode(prod, 0)];
  const max = t.maxEpisodes();
  const atBudget = prod.budgetCredits !== null && prod.spentCredits >= prod.budgetCredits;

  // Render-ahead: plan episode N+1 as soon as episode N is in post.
  const last = episodes.at(-1)!;
  if (!atBudget && last.index + 1 < max && ["editing", "rendering", "published"].includes(last.status) && last.script) {
    episodes.push(await ensureEpisode(prod, last.index + 1));
  }

  const busyShots = await activeJobsByRef(JOB.shot, "shot", (await Promise.all(episodes.filter((e) => e.status !== "published").map((e) => listShots(e.id)))).flat().map((s) => s.id));
  const slots = { free: Math.max(0, prod.settings.concurrency - busyShots.size) };
  let primary: { stage: ProductionRow["status"]; message: string; index: number } | null = null;
  for (const ep of episodes) {
    if (ep.status === "published" || ep.status === "failed") continue;
    const res = await advanceEpisode(t, ep, slots);
    if (!res) continue;
    if ("outcome" in res) return res.outcome;
    if ("failed" in res) {
      await updateEpisode(ep.id, { status: "failed", error: res.failed });
      await addMessage(prod, { kind: "error", content: `Episode ${ep.index + 1} failed: ${res.failed}` });
      if (prod.mode === "one_shot") return failProduction(t, res.failed);
      continue;
    }
    if (!primary) primary = { ...res, index: ep.index };
  }

  episodes = await listEpisodes(prod.id);
  const published = episodes.filter((e) => e.status === "published").length;
  const failedEps = episodes.filter((e) => e.status === "failed").length;
  const activeEps = episodes.filter((e) => e.status !== "published" && e.status !== "failed");
  if (prod.mode !== "one_shot" && failedEps >= 2 && published === 0) return failProduction(t, "several episodes in a row could not be produced");

  if (!activeEps.length) {
    const lastIdx = episodes.at(-1)?.index ?? -1;
    if (lastIdx + 1 >= max) {
      return complete(t, prod.mode === "one_shot" ? `"${prod.bible!.title}" is finished and published.` : `Series complete: ${published} episode${published === 1 ? "" : "s"} published.`);
    }
    if (atBudget) return complete(t, `Budget reached (${prod.spentCredits} of ${prod.budgetCredits} credits) after ${published} episode${published === 1 ? "" : "s"}. The channel has ended.`);
    // Next episode (normally created by render-ahead above).
    await ensureEpisode(prod, lastIdx + 1);
    return t.wait(250);
  }

  if (primary) {
    await setProductionStatus(prod.id, primary.stage, primary.message, { currentEpisode: primary.index, pendingApproval: null });
  }
  return t.wait();
}
