"use client";
import * as React from "react";
import { Clapperboard, Pause, Play } from "lucide-react";
import type { EpisodeDTO, ProductionStateDTO, ShotDTO } from "@/lib/api/types";
import { ChannelPlayer } from "@/components/player/channel-player";
import { PrintFrame } from "@/components/media/print-frame";
import { Button } from "@/components/ui";
import { cn, formatDuration } from "@/lib/utils";
import { SHOT_STATUS, cssAspect, shotThumb } from "./labels";

/** Stage box that is as large as the viewport allows while keeping the picture's ratio. */
export function stageBoxStyle(aspect: string): React.CSSProperties {
  const [w, h] = aspect.split(":").map(Number);
  const ratio = w && h ? w / h : 16 / 9;
  const height = "clamp(200px, calc(100dvh - 330px), 780px)";
  return { aspectRatio: cssAspect(aspect), width: `min(100%, calc(${height} * ${ratio}))` };
}

const isBuilding = (e: EpisodeDTO | null | undefined) => !!e && e.status !== "published" && e.status !== "failed";

/** The big picture: the aired episode / live channel, or the episode assembling shot by shot. */
export function Stage({
  state,
  episode,
  onWatchAired,
  watchingAired,
}: {
  state: ProductionStateDTO;
  episode: EpisodeDTO | null;
  /** Switch from the assembling view to the latest aired episode. */
  onWatchAired?: (() => void) | null;
  watchingAired?: boolean;
}) {
  const { production: p } = state;
  const box = stageBoxStyle(p.aspectRatio);
  const building = isBuilding(episode);

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-background px-0 py-0 lg:px-4 lg:py-3">
      <div style={box} className="mx-auto min-w-0">
        {!episode ? (
          <EmptyStage state={state} />
        ) : building && !watchingAired ? (
          <Assembling state={state} episode={episode} onWatchAired={onWatchAired ?? null} />
        ) : (
          <AiredPlayer state={state} episode={episode} />
        )}
      </div>
    </div>
  );
}

function EmptyStage({ state }: { state: ProductionStateDTO }) {
  const { production: p } = state;
  const msg =
    p.status === "failed"
      ? (p.lastError ?? "This production failed before the first episode.")
      : p.status === "stopped"
        ? "This production was stopped before any episode finished."
        : p.status === "awaiting_approval"
          ? "Approve the story bible and the first episode starts."
          : "The Director is writing the story. Episode 1 starts building here as soon as it is ready.";
  return (
    <div className="flex size-full flex-col items-center justify-center gap-2 rounded-[6px] border border-border bg-surface px-6 text-center" style={{ aspectRatio: cssAspect(p.aspectRatio) }}>
      <Clapperboard className="size-5 text-subtle" aria-hidden />
      <p className="max-w-sm text-sm text-muted" role="status">
        {msg}
      </p>
    </div>
  );
}

function AiredPlayer({ state, episode }: { state: ProductionStateDTO; episode: EpisodeDTO }) {
  const { production: p } = state;
  const latestAired = [...state.episodes].filter((e) => e.status === "published").sort((a, b) => b.index - a.index)[0];
  const isLatest = latestAired?.id === episode.id;
  const live = isLatest && state.stream.live;
  return (
    <ChannelPlayer
      key={episode.id}
      playlistUrl={live ? state.stream.playlistUrl : null}
      live={live}
      fallbackSrc={episode.render?.url ?? null}
      poster={episode.poster?.url ?? p.cover?.posterUrl ?? p.cover?.thumbnailUrl ?? null}
      aspect={cssAspect(p.aspectRatio)}
      label={`Episode ${episode.index + 1}${episode.title ? `: ${episode.title}` : ""}`}
      empty={episode.status === "failed" ? (episode.error ?? "This episode failed.") : "This episode has no render yet."}
    />
  );
}

// ------------------------------------------------------------------------------ assembling

/** First shot that is not finished: the one being made right now. */
function currentShot(shots: ShotDTO[]): ShotDTO | null {
  return shots.find((s) => s.status !== "ready" && s.status !== "failed" && s.status !== "skipped") ?? null;
}

function Assembling({ state, episode, onWatchAired }: { state: ProductionStateDTO; episode: EpisodeDTO; onWatchAired: (() => void) | null }) {
  const { production: p } = state;
  const shots = React.useMemo(() => state.shots.filter((s) => s.episodeId === episode.id).sort((a, b) => a.index - b.index), [state.shots, episode.id]);
  const current = currentShot(shots);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [playIdx, setPlayIdx] = React.useState(0);
  const playable = React.useMemo(() => shots.filter((s) => s.status === "ready" && (s.final ?? s.clip)?.kind === "video"), [shots]);
  const focus = (playing ? playable[playIdx] : null) ?? shots.find((s) => s.id === picked) ?? current ?? shots[shots.length - 1] ?? null;
  const aspect = cssAspect(p.aspectRatio);

  const stripRef = React.useRef<HTMLDivElement>(null);
  const currentId = current?.id;
  React.useEffect(() => {
    if (!currentId) return;
    const el = stripRef.current?.querySelector<HTMLElement>(`[data-shot="${currentId}"]`);
    el?.scrollIntoView({ block: "nearest", inline: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [currentId]);

  const stage = (
    <div className="relative size-full overflow-hidden rounded-[6px] border border-border bg-background" style={{ aspectRatio: aspect }}>
      {playing && focus && (focus.final ?? focus.clip) ? (
        <video
          key={focus.id}
          src={(focus.final ?? focus.clip)!.url}
          autoPlay
          muted
          playsInline
          onEnded={() => (playIdx + 1 < playable.length ? setPlayIdx(playIdx + 1) : setPlaying(false))}
          className="size-full object-contain"
        />
      ) : focus ? (
        <FocusShot shot={focus} aspect={aspect} />
      ) : (
        <div className="grid size-full place-items-center text-sm text-muted">Planning the shots for episode {episode.index + 1}</div>
      )}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 bg-gradient-to-b from-black/70 to-transparent p-2.5">
        <span className="rounded-[3px] bg-black/70 px-2 py-1 text-xs font-medium text-fg">
          Episode {episode.index + 1}
          {focus ? `, shot ${focus.index + 1} of ${shots.length}` : ""}
          {focus && focus.status !== "ready" ? (
            <>
              {/* The gap is visual only; screen readers would run "12" into "Shooting". */}
              <span className="sr-only">, </span>
              <span className="ml-2 text-muted">{shotStatusText(focus)}</span>
            </>
          ) : null}
        </span>
        <span className="rounded-[3px] bg-black/70 px-2 py-1 text-xs text-accent">{episode.stage}</span>
      </div>
      <div className="absolute bottom-2.5 left-2.5 flex gap-1.5">
        {playable.length > 0 ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setPlayIdx(0);
              setPlaying((v) => !v);
            }}
          >
            {playing ? <Pause /> : <Play />} {playing ? "Stop preview" : `Play ${playable.length} finished ${playable.length === 1 ? "shot" : "shots"}`}
          </Button>
        ) : null}
        {onWatchAired ? (
          <Button variant="secondary" size="sm" onClick={onWatchAired}>
            Watch last aired episode
          </Button>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-1">
      {stage}
      {/* Filmstrip in story order. */}
      <div ref={stripRef} className="flex gap-1 overflow-x-auto pb-1" role="listbox" aria-label={`Shots of episode ${episode.index + 1}`}>
        {shots.length === 0
          ? Array.from({ length: 6 }).map((_, i) => <div key={i} className="aspect-video h-12 flex-none animate-pulse rounded-[4px] bg-surface motion-reduce:animate-none" />)
          : shots.map((s) => {
              const st = SHOT_STATUS[s.status];
              const th = shotThumb(s);
              const isCurrent = s.id === currentId;
              const isFocus = s.id === focus?.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="option"
                  aria-selected={isFocus}
                  data-shot={s.id}
                  onClick={() => {
                    setPlaying(false);
                    setPicked(s.id);
                  }}
                  aria-label={`Shot ${s.index + 1}: ${st.label}`}
                  className={cn(
                    "relative h-14 flex-none overflow-hidden rounded-[4px] border bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isFocus ? "border-grade" : isCurrent ? "border-accent/70" : "border-border",
                  )}
                  style={{ aspectRatio: aspect }}
                >
                  <PrintFrame
                    state={st.state}
                    progress={st.progress}
                    imageSrc={th.image}
                    aspect={aspect}
                    className="h-full"
                    style={{ aspectRatio: "auto" }}
                    ngMessage={false}
                  />
                  <span className="absolute bottom-0.5 left-1 z-10 text-[10px] font-semibold text-fg [text-shadow:0_1px_2px_rgb(0_0_0/0.8)] t-data">{s.index + 1}</span>
                </button>
              );
            })}
      </div>
    </div>
  );
}

function shotStatusText(s: ShotDTO): string {
  const st = SHOT_STATUS[s.status];
  return s.status === "failed" ? "Failed" : s.status === "pending" || s.status === "skipped" ? "Queued" : `${st.label} ${Math.round(st.progress * 100)}%`;
}

function FocusShot({ shot, aspect }: { shot: ShotDTO; aspect: string }) {
  const st = SHOT_STATUS[shot.status];
  const th = shotThumb(shot);
  return (
    <PrintFrame
      state={st.state}
      progress={st.progress}
      imageSrc={th.image}
      videoSrc={th.video}
      autoPlay
      aspect={aspect}
      className="size-full"
      style={{ aspectRatio: "auto" }}
      badge={shot.durationMs ? formatDuration(shot.durationMs) : undefined}
      ngMessage={
        <div className="absolute inset-x-3 bottom-12 z-[6] text-xs font-semibold">
          <span className="text-fg">{shot.error ?? "This shot failed"}</span>
          <span className="ml-2 text-muted">Not billed</span>
        </div>
      }
      alt={shot.spec.action}
    />
  );
}

