"use client";
import * as React from "react";
import { Lock, Volume2, VolumeX } from "lucide-react";
import type { AssetDTO } from "@/lib/api/types";
import type { Clip, Timeline, Track } from "@/lib/timeline/schema";
import { PrintFrame } from "@/components/media/print-frame";
import { cn } from "@/lib/utils";
import { Clock, useClock } from "./clock";
import { LANES, clipDur, clipEnd, clipLabel, laneOf, mapClip, withEnd, withStart, withTrimStart } from "./model";

const LABEL_W = 92;
const ROW_H: Record<string, number> = { Picture: 54, Captions: 30, Titles: 30, Dialogue: 34, Score: 34, Effects: 34 };

const TONE: Record<string, string> = {
  Captions: "bg-surface-2 text-fg border-border-strong",
  Titles: "bg-surface-2 text-fg border-border-strong",
  Dialogue: "bg-success/25 text-fg border-success/50",
  Score: "bg-accent/20 text-fg border-accent/50",
  Effects: "bg-fg/10 text-fg border-border-strong",
  Picture: "bg-surface text-fg border-border-strong",
};

interface Props {
  timeline: Timeline;
  assets: Record<string, AssetDTO>;
  clock: Clock;
  selectedId: string | null;
  pps: number;
  durationMs: number;
  onSelect: (id: string | null) => void;
  onBegin: () => void;
  onUpdate: (fn: (t: Timeline) => Timeline) => void;
  onSeek: (ms: number) => void;
  onToggleTrack: (trackId: string, key: "muted" | "locked") => void;
}

type Drag =
  | { mode: "move" | "trimL" | "trimR"; id: string; x0: number; orig: Clip; started: boolean; locked: boolean }
  | null;

export function TrackView({ timeline, assets, clock, selectedId, pps, durationMs, onSelect, onBegin, onUpdate, onSeek, onToggleTrack }: Props) {
  const drag = React.useRef<Drag>(null);
  const [snapAt, setSnapAt] = React.useState<number | null>(null);
  const contentMs = Math.max(durationMs + 8000, 20000);
  const width = Math.round((contentMs * pps) / 1000);
  const x = (ms: number) => (ms * pps) / 1000;

  const rows = React.useMemo(() => {
    const seen: Record<string, number> = {};
    return [...timeline.tracks]
      .map((t, i) => ({ t, i, lane: laneOf(t) }))
      .sort((a, b) => LANES.indexOf(a.lane) - LANES.indexOf(b.lane) || a.i - b.i)
      .map(({ t, lane }) => {
        seen[lane] = (seen[lane] ?? 0) + 1;
        return { track: t, lane, name: seen[lane] > 1 ? `${lane} ${seen[lane]}` : lane };
      });
  }, [timeline.tracks]);

  const snapPoints = React.useCallback(
    (excludeId: string) => {
      const pts = [0, clock.get()];
      for (const tr of timeline.tracks) for (const c of tr.clips) if (c.id !== excludeId) pts.push(c.startMs, clipEnd(c));
      for (const m of timeline.markers) pts.push(m.atMs);
      return pts;
    },
    [timeline, clock],
  );
  const snap = (value: number, pts: number[], threshold: number): { v: number; hit: number | null } => {
    let best: number | null = null;
    let bestD = threshold;
    for (const p of pts) {
      const d = Math.abs(p - value);
      if (d <= bestD) {
        best = p;
        bestD = d;
      }
    }
    return best === null ? { v: value, hit: null } : { v: best, hit: best };
  };

  const down = (e: React.PointerEvent, c: Clip, mode: "move" | "trimL" | "trimR", locked: boolean) => {
    e.stopPropagation();
    onSelect(c.id);
    if (locked || e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, id: c.id, x0: e.clientX, orig: c, started: false, locked };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dxPx = e.clientX - d.x0;
    if (!d.started) {
      if (Math.abs(dxPx) < 3) return;
      d.started = true;
      onBegin();
    }
    const dMs = (dxPx / pps) * 1000;
    const threshold = (8 / pps) * 1000;
    const pts = snapPoints(d.id);
    const o = d.orig;
    let hit: number | null = null;
    const asset = "assetId" in o ? assets[o.assetId] : undefined;
    if (d.mode === "move") {
      let start = Math.max(0, o.startMs + dMs);
      const a = snap(start, pts, threshold);
      const b = snap(start + clipDur(o), pts, threshold);
      if (a.hit !== null) {
        start = a.v;
        hit = a.hit;
      } else if (b.hit !== null) {
        start = b.v - clipDur(o);
        hit = b.hit;
      }
      const s = Math.max(0, Math.round(start));
      onUpdate((t) => mapClip(t, d.id, () => withStart(o, s)));
    } else if (d.mode === "trimR") {
      const s = snap(clipEnd(o) + dMs, pts, threshold);
      hit = s.hit;
      onUpdate((t) =>
        mapClip(t, d.id, () => {
          let n = withEnd(o, s.v);
          const max = asset?.durationMs;
          if (max && (n.type === "video" || n.type === "audio") && n.outMs > max) n = n.type === "video" ? { ...n, outMs: max } : { ...n, outMs: max };
          return n;
        }),
      );
    } else {
      const s = snap(o.startMs + dMs, pts, threshold);
      hit = s.hit;
      onUpdate((t) => mapClip(t, d.id, () => withTrimStart(o, s.v)));
    }
    setSnapAt(hit);
  };
  const up = () => {
    drag.current = null;
    setSnapAt(null);
  };

  // Ruler ticks
  const stepSec = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * pps >= 80) ?? 600;
  const ticks: number[] = [];
  for (let s = 0; s * 1000 <= contentMs; s += stepSec) ticks.push(s);

  const seekFromEvent = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onSeek(((e.clientX - r.left) / pps) * 1000);
  };
  const scrub = React.useRef(false);

  return (
    <div className="relative select-none" style={{ width: LABEL_W + width }} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {/* ruler */}
      <div className="sticky top-0 z-30 flex h-6 border-b border-border bg-background">
        <div className="sticky left-0 z-40 flex-none border-r border-border bg-background" style={{ width: LABEL_W }} />
        <div
          className="relative h-full flex-1 cursor-text touch-none"
          role="slider"
          aria-label="Playhead"
          aria-valuemin={0}
          aria-valuemax={durationMs}
          aria-valuenow={Math.round(clock.get())}
          tabIndex={-1}
          onPointerDown={(e) => {
            scrub.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            seekFromEvent(e);
          }}
          onPointerMove={(e) => {
            if (scrub.current) seekFromEvent(e);
          }}
          onPointerUp={() => (scrub.current = false)}
        >
          {ticks.map((s) => (
            <div key={s} className="absolute inset-y-0 border-l border-border-strong pl-1 text-[10.5px] leading-6 text-subtle" style={{ left: x(s * 1000) }}>
              {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
            </div>
          ))}
        </div>
      </div>

      {/* lanes */}
      <div className="relative">
        {rows.map(({ track, lane, name }) => (
          <div key={track.id} className="flex border-b border-border/70" style={{ height: ROW_H[lane] ?? 34 }}>
            <div className="sticky left-0 z-20 flex flex-none items-center gap-1 border-r border-border bg-background px-2 text-[12px] text-muted" style={{ width: LABEL_W }}>
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {track.locked ? <Lock className="size-3 text-subtle" aria-label="Locked" /> : null}
              {track.type !== "video" && track.type !== "subtitle" && track.type !== "text" ? (
                <button type="button" aria-label={track.muted ? `Unmute ${name}` : `Mute ${name}`} aria-pressed={track.muted} onClick={() => onToggleTrack(track.id, "muted")} className="grid size-5 place-items-center rounded text-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {track.muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
                </button>
              ) : null}
            </div>
            <div className="relative flex-1 cursor-default" onPointerDown={(e) => { onSelect(null); seekFromEvent(e); }}>
              {track.clips.map((c) => (
                <ClipBlock key={c.id} clip={c} lane={lane} track={track} asset={"assetId" in c ? assets[c.assetId] : undefined} aspect={`${timeline.width} / ${timeline.height}`} left={x(c.startMs)} w={Math.max(4, x(clipDur(c)))} selected={c.id === selectedId} onDown={down} />
              ))}
            </div>
          </div>
        ))}
        {snapAt !== null ? <div className="pointer-events-none absolute inset-y-0 z-20 w-px bg-grade" style={{ left: LABEL_W + x(snapAt) }} /> : null}
        {timeline.markers.map((m, i) => (
          <div key={i} className="pointer-events-none absolute inset-y-0 z-10 w-px bg-fg/20" style={{ left: LABEL_W + x(m.atMs) }} title={m.label} />
        ))}
        <Playhead clock={clock} pps={pps} />
      </div>
    </div>
  );
}

function Playhead({ clock, pps }: { clock: Clock; pps: number }) {
  const t = useClock(clock);
  return (
    <div className="pointer-events-none absolute inset-y-0 z-30" style={{ left: LABEL_W + (t * pps) / 1000 }}>
      <div className="absolute -top-6 -ml-[5px] h-0 w-0 border-x-[5px] border-t-[7px] border-x-transparent border-t-accent" />
      <div className="absolute inset-y-0 -ml-px w-0.5 bg-accent" />
    </div>
  );
}

function ClipBlock({
  clip,
  lane,
  track,
  asset,
  aspect,
  left,
  w,
  selected,
  onDown,
}: {
  clip: Clip;
  lane: string;
  track: Track;
  asset?: AssetDTO;
  aspect: string;
  left: number;
  w: number;
  selected: boolean;
  onDown: (e: React.PointerEvent, c: Clip, mode: "move" | "trimL" | "trimR", locked: boolean) => void;
}) {
  const thumb = asset ? (asset.posterUrl ?? asset.thumbnailUrl ?? (asset.kind === "image" ? asset.url : null)) : null;
  const picture = lane === "Picture";
  const label = clipLabel(clip);
  const trans = (clip.type === "video" || clip.type === "image") && clip.transitionIn && clip.transitionIn.type !== "cut" ? clip.transitionIn.type : null;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${lane} clip ${label}`}
      aria-pressed={selected}
      onPointerDown={(e) => onDown(e, clip, "move", track.locked)}
      className={cn(
        "group absolute inset-y-[2px] touch-none overflow-hidden rounded-[4px] border text-[11.5px] outline-none",
        TONE[lane],
        track.locked ? "cursor-not-allowed opacity-70" : "cursor-grab active:cursor-grabbing",
        selected ? "z-10 ring-2 ring-grade" : "focus-visible:ring-2 focus-visible:ring-ring",
        track.muted && "opacity-50",
      )}
      style={{ left, width: w }}
    >
      {picture ? (
        <>
          <div className="absolute inset-0 bg-repeat-x opacity-90" style={thumb ? { backgroundImage: `url(${thumb})`, backgroundSize: "auto 100%" } : undefined} />
          {thumb && w > 70 ? (
            <div className="absolute inset-y-0 left-0" style={{ aspectRatio: aspect }}>
              <PrintFrame state="printed" imageSrc={thumb} aspect={aspect} grain={false} className="size-full rounded-none" style={{ aspectRatio: aspect }} />
            </div>
          ) : null}
          <div className="absolute inset-x-0 bottom-0 truncate bg-black/65 px-1.5 py-px text-[10.5px] leading-[14px] text-fg">{label}</div>
        </>
      ) : (
        <div className="truncate px-1.5 leading-[26px]">{label}</div>
      )}
      {trans ? <span className="absolute left-0 top-0 rounded-br bg-grade px-1 text-[9.5px] font-semibold leading-3 text-grade-fg">{trans}</span> : null}
      <span onPointerDown={(e) => onDown(e, clip, "trimL", track.locked)} className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-grade/0 hover:bg-grade/60" aria-hidden />
      <span onPointerDown={(e) => onDown(e, clip, "trimR", track.locked)} className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-grade/0 hover:bg-grade/60" aria-hidden />
    </div>
  );
}
