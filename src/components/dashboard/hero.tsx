"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Clapperboard, Layers, Pause, Play, Settings2, Square } from "lucide-react";
import { Button, Input, Progress } from "@/components/ui";
import { shotThumb, STATUS_LABEL, TONE_DOT, coverOf } from "@/components/director/labels";
import { useReducedMotion } from "@/components/marketing/media";
import { api, qk } from "@/lib/api/client";
import type { ProductionStateDTO, ProductionSummaryDTO } from "@/lib/api/types";
import { cn, formatCredits } from "@/lib/utils";
import { ConfirmStop, ProductionMenu, ProductionSettingsDialog, canPause, canResume, canStop, useProductionActions } from "./production-actions";

/** What the hero tracks: anything that is running, paused, or waiting on the user. */
export function isActiveProduction(p: ProductionSummaryDTO) {
  return ["planning", "casting", "producing", "editing", "publishing", "paused", "awaiting_approval"].includes(p.status);
}

function progressOf(state: ProductionStateDTO | undefined, p: ProductionSummaryDTO) {
  const ep = state?.episodes.find((e) => e.index === state.production.currentEpisode) ?? state?.episodes.filter((e) => e.status !== "published").sort((a, b) => a.index - b.index)[0];
  if (ep) return { value: ep.progress, stage: ep.stage, ready: ep.shotsReady, total: ep.shotsTotal, episode: ep.index };
  const done = p.status === "completed";
  return { value: done ? 1 : 0.05, stage: STATUS_LABEL[p.status].label, ready: 0, total: 0, episode: Math.max(1, p.currentEpisode) };
}

/** Latest finished shot (or the cover) as the hero picture. */
function heroMedia(state: ProductionStateDTO | undefined, p: ProductionSummaryDTO) {
  const ready = (state?.shots ?? []).filter((s) => s.status === "ready" || s.keyframe).sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  for (const s of ready) {
    const t = shotThumb(s);
    if (t.image || t.video) return t;
  }
  return coverOf(p);
}

export function ProductionsHero({ productions, loading }: { productions: ProductionSummaryDTO[]; loading: boolean }) {
  const active = React.useMemo(() => productions.filter(isActiveProduction), [productions]);
  const [pick, setPick] = React.useState<string | null>(null);
  const [paused, setPaused] = React.useState(false);
  const [idx, setIdx] = React.useState(0);
  const reduced = useReducedMotion();

  // Rotate through running productions unless the viewer is interacting or chose one.
  React.useEffect(() => {
    if (active.length < 2 || paused || pick || reduced) return;
    const t = setInterval(() => setIdx((i) => i + 1), 9000);
    return () => clearInterval(t);
  }, [active.length, paused, pick, reduced]);

  if (loading) return <div className="aspect-[16/9] max-h-[460px] min-h-[280px] w-full animate-pulse rounded-[6px] bg-surface-2 md:aspect-[21/9]" aria-busy />;
  if (active.length === 0) return <EmptyHero />;

  const current = active.find((p) => p.id === pick) ?? active[idx % active.length];

  return (
    <section aria-label="Running productions" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocusCapture={() => setPaused(true)} onBlurCapture={() => setPaused(false)}>
      <HeroCard key={current.id} p={current} />
      {active.length > 1 ? (
        <ul className="mt-1 grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-5" aria-label="Switch production">
          {active.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => setPick(p.id)}
                aria-pressed={p.id === current.id}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-[6px] border bg-surface p-1.5 pr-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  p.id === current.id ? "border-ring" : "border-border hover:border-border-strong",
                )}
              >
                <MiniThumb p={p} />
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium">{p.title}</span>
                  <span className="flex items-center gap-1.5 text-[12px] text-muted">
                    <span className={cn("size-1.5 rounded-full", TONE_DOT[STATUS_LABEL[p.status].tone])} aria-hidden />
                    {p.pendingApproval ? "Needs you" : STATUS_LABEL[p.status].label}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function MiniThumb({ p }: { p: ProductionSummaryDTO }) {
  const { image } = coverOf(p);
  return (
    <span className="relative block aspect-video w-[72px] flex-none overflow-hidden rounded-[3px] bg-background">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {image ? <img src={image} alt="" className="size-full object-cover" /> : <Clapperboard className="absolute inset-0 m-auto size-4 text-subtle" aria-hidden />}
    </span>
  );
}

function HeroCard({ p }: { p: ProductionSummaryDTO }) {
  const state = useQuery({
    queryKey: qk.production(p.id),
    queryFn: () => api.production(p.id),
    refetchInterval: 6000,
    retry: false,
  });
  const act = useProductionActions(p);
  const [dialog, setDialog] = React.useState<null | "edit" | "stop">(null);
  const prog = progressOf(state.data, p);
  const media = heroMedia(state.data, p);
  const st = STATUS_LABEL[p.status];
  const working = st.tone === "run";
  const reduced = useReducedMotion();

  return (
    <div className="relative isolate overflow-hidden rounded-[6px] border border-border bg-background">
      <div className="relative aspect-[16/11] max-h-[460px] min-h-[300px] w-full md:aspect-[21/9]">
        {media.video && !reduced ? (
          <video key={media.video} src={media.video} poster={media.image ?? undefined} autoPlay muted loop playsInline className={cn("absolute inset-0 size-full object-cover", !working && "opacity-70")} />
        ) : media.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={media.image} alt="" className={cn("absolute inset-0 size-full object-cover", !working && "opacity-70")} />
        ) : (
          <div className="absolute inset-0 grid place-items-center text-subtle">
            <span className="flex flex-col items-center gap-2 text-[13px]">
              <Clapperboard className="size-6" strokeWidth={1.5} aria-hidden /> First picture arrives soon
            </span>
          </div>
        )}
        {/* legibility scrim, functional only */}
        <div className="absolute inset-x-0 bottom-0 h-[85%] bg-gradient-to-t from-black/95 via-black/75 to-transparent" aria-hidden />

        <div className="absolute left-4 top-4 flex items-center gap-2 text-[12px] font-semibold">
          <span className="inline-flex items-center gap-1.5 rounded-[3px] bg-black/70 px-1.5 py-1">
            <span className={cn("size-1.5 rounded-full", working ? "tally-dot is-live" : TONE_DOT[st.tone])} aria-hidden />
            {p.pendingApproval ? "Needs your approval" : st.label}
          </span>
          {p.streamStatus === "live" ? <span className="rounded-[3px] bg-black/70 px-1.5 py-1">On air</span> : null}
        </div>
        <div className="absolute right-3 top-3">
          <ProductionMenu p={p} tone="overlay" />
        </div>

        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-4 p-4 md:flex-row md:items-end md:justify-between md:p-5">
          <div className="min-w-0 md:max-w-[58%]">
            <h2 className="t-title truncate text-[26px] leading-[1.05] md:text-[34px]">{p.title}</h2>
            <p className="mt-1.5 line-clamp-1 text-[13.5px] text-fg/80">{p.logline ?? p.prompt}</p>
            <div className="mt-3 flex items-center gap-3">
              <Progress value={prog.value} tone="accent" className="h-1 max-w-[360px] bg-white/20" />
              <span className="t-data text-[13px]">{Math.round(prog.value * 100)}%</span>
            </div>
            <p className="mt-1.5 text-[12.5px] text-fg/75">
              {p.episodeCount > 1 || p.mode !== "one_shot" ? <>Episode <span className="t-data">{prog.episode}</span>{p.episodeCount > 1 ? <> of <span className="t-data">{p.episodeCount}</span></> : null}. </> : null}
              {prog.stage}
              {prog.total ? <>, <span className="t-data">{prog.ready}</span> of <span className="t-data">{prog.total}</span> shots done</> : null}
              {p.spentCredits ? <>. <span className="t-data">{formatCredits(p.spentCredits)}</span> credits so far</> : null}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canResume(p.status) ? (
              <Button variant="secondary" loading={act.resume.isPending} onClick={() => act.resume.mutate()}>
                <Play /> Resume
              </Button>
            ) : canPause(p.status) ? (
              <Button variant="secondary" loading={act.pause.isPending} onClick={() => act.pause.mutate()}>
                <Pause /> Pause
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setDialog("edit")}>
              <Settings2 /> Edit
            </Button>
            {canStop(p.status) ? (
              <Button variant="secondary" onClick={() => setDialog("stop")}>
                <Square /> Cancel
              </Button>
            ) : null}
            <Button asChild variant="primary">
              <Link href={`/app/director/${p.id}`}>{p.pendingApproval ? "Review" : "Open studio"}</Link>
            </Button>
          </div>
        </div>
      </div>
      <ConfirmStop p={p} open={dialog === "stop"} onClose={() => setDialog(null)} />
      {dialog === "edit" ? <ProductionSettingsDialog p={p} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

function EmptyHero() {
  const router = useRouter();
  const [prompt, setPrompt] = React.useState("");
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    router.push(`/app/director/new${prompt.trim() ? `?prompt=${encodeURIComponent(prompt.trim())}` : ""}`);
  };
  return (
    <section aria-label="Start a production" className="rounded-[6px] border border-border bg-surface p-5 md:p-7">
      <h2 className="t-title max-w-[22ch] text-[28px] leading-[1.05] md:text-[38px]">Nothing is running. Start your next film.</h2>
      <p className="mt-2 max-w-[60ch] text-[14px] text-muted">Describe it in a line. The Director writes it, casts it, generates every shot and edits the episode.</p>
      <form onSubmit={go} className="mt-5 flex max-w-2xl flex-col gap-2 sm:flex-row">
        <Input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="A lighthouse keeper finds a door in the sea" aria-label="Describe your film" className="h-11 text-[14px] sm:flex-1" />
        <Button type="submit" variant="primary" size="lg">
          Start a production
        </Button>
      </form>
      <p className="mt-4 text-[13px] text-muted">
        Or show it a story you like:{" "}
        <Link href="/app/formats" className="inline-flex items-center gap-1 rounded-sm text-fg underline underline-offset-4 hover:text-grade focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Layers className="size-3.5" aria-hidden /> Make videos like this
        </Link>
      </p>
    </section>
  );
}
