"use client";
import * as React from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Pause, Play, Redo2, Scissors, SkipBack, SkipForward, SlidersHorizontal, Trash2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { api, ApiError, qk } from "@/lib/api/client";
import type { AssetDTO, TimelineDTO } from "@/lib/api/types";
import { timelineDurationMs, type Clip, type Timeline, type Track } from "@/lib/timeline/schema";
import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Kbd, Sheet, SheetContent, SheetTitle, Skeleton, Switch, Tooltip, toast,
} from "@/components/ui";
import { cn, timecode } from "@/lib/utils";
import { AddMedia } from "./add-media";
import { Clock, useClock } from "./clock";
import { Inspector } from "./inspector";
import { clipEnd, clipDur, findClip, rippleTrack, splitClip, uid } from "./model";
import { Monitor } from "./monitor";
import { RenderDialog } from "./render-dialog";
import { TrackView } from "./track-view";

type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";

export function TimelineEditor({ timelineId }: { timelineId: string }) {
  const q = useQuery({
    queryKey: qk.timeline(timelineId),
    queryFn: () => api.timeline(timelineId),
    refetchOnWindowFocus: false,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });
  if (q.isPending) return <EditorSkeleton />;
  if (q.isError || !q.data) {
    const nf = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="mx-auto flex max-w-lg flex-col items-center gap-3 px-4 py-20 text-center">
        <h1 className="t-title text-[22px]">{nf ? "This timeline does not exist" : "The editor could not load this timeline"}</h1>
        <p className="text-sm text-muted">{nf ? "It may have been deleted, or it belongs to another account." : "Check your connection and try again."}</p>
        <div className="flex gap-2">
          {!nf ? <Button variant="outline" onClick={() => void q.refetch()}>Try again</Button> : null}
          <Button variant="primary" asChild><Link href="/app/director">Back to productions</Link></Button>
        </div>
      </div>
    );
  }
  return <EditorView key={q.data.id} dto={q.data} />;
}

function EditorSkeleton() {
  return (
    <div className="flex h-full min-h-[600px] flex-col">
      <div className="flex items-center gap-3 border-b border-border px-4 py-2.5"><Skeleton className="h-6 w-48" /></div>
      <Skeleton className="m-4 flex-1 rounded-[6px]" />
      <Skeleton className="h-60 rounded-none" />
    </div>
  );
}

function useFit(aspect: number) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [box, setBox] = React.useState({ w: 0, h: 0 });
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const W = el.clientWidth;
      const H = el.clientHeight;
      if (!W || !H) return;
      const w = Math.min(W, H * aspect);
      setBox({ w: Math.floor(w), h: Math.floor(w / aspect) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [aspect]);
  return { ref, box };
}

function EditorView({ dto }: { dto: TimelineDTO }) {
  const qc = useQueryClient();
  const [tl, setTl] = React.useState<Timeline>(dto.data);
  const [assets, setAssets] = React.useState<Record<string, AssetDTO>>(dto.assets ?? {});
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [rate, setRate] = React.useState(1);
  const [pps, setPps] = React.useState(48);
  const [ripple, setRipple] = React.useState(true);
  const [save, setSave] = React.useState<SaveState>("saved");
  const [renderOpen, setRenderOpenRaw] = React.useState<null | "preview" | "export">(null);
  const [renderKey, setRenderKey] = React.useState(0);
  const setRenderOpen = (v: null | "preview" | "export") => {
    if (v) setRenderKey((k) => k + 1);
    setRenderOpenRaw(v);
  };
  const [inspectorOpen, setInspectorOpen] = React.useState(false);
  const clock = React.useMemo(() => new Clock(), []);
  const tlRef = React.useRef(tl);
  React.useLayoutEffect(() => {
    tlRef.current = tl;
  });
  const version = React.useRef(dto.version);
  const past = React.useRef<Timeline[]>([]);
  const future = React.useRef<Timeline[]>([]);
  const [hist, setHist] = React.useState({ u: 0, r: 0 });
  const bump = React.useCallback(() => setHist({ u: past.current.length, r: future.current.length }), []);
  const lastEdit = React.useRef<{ key: string; at: number } | null>(null);
  const savedRef = React.useRef<Timeline>(dto.data);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  const duration = React.useMemo(() => timelineDurationMs(tl), [tl]);
  const durationRef = React.useRef(duration);
  React.useLayoutEffect(() => {
    durationRef.current = duration;
  });
  const fps = tl.fps;

  // ----------------------------------------------------------------- history
  const begin = React.useCallback(() => {
    past.current.push(tlRef.current);
    if (past.current.length > 100) past.current.shift();
    future.current = [];
    lastEdit.current = null;
    bump();
  }, [bump]);
  const update = React.useCallback((fn: (t: Timeline) => Timeline) => {
    setTl((t) => fn(t));
    setSave((s) => (s === "conflict" ? s : "dirty"));
  }, []);
  const edit = React.useCallback(
    (fn: (t: Timeline) => Timeline, key?: string) => {
      const now = Date.now();
      if (key && lastEdit.current?.key === key && now - lastEdit.current.at < 900) {
        lastEdit.current.at = now;
      } else {
        begin();
        if (key) lastEdit.current = { key, at: now };
      }
      update(fn);
    },
    [begin, update],
  );
  const undo = React.useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(tlRef.current);
    setTl(prev);
    setSave((s) => (s === "conflict" ? s : "dirty"));
    lastEdit.current = null;
    bump();
  }, [bump]);
  const redo = React.useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(tlRef.current);
    setTl(next);
    setSave((s) => (s === "conflict" ? s : "dirty"));
    bump();
  }, [bump]);

  // ----------------------------------------------------------------- autosave
  const saving = React.useRef<Promise<boolean> | null>(null);
  const flush = React.useCallback(async (): Promise<boolean> => {
    if (saving.current) await saving.current.catch(() => false);
    const snapshot = tlRef.current;
    if (snapshot === savedRef.current) return true;
    setSave("saving");
    const p = (async () => {
      try {
        const res = await api.saveTimeline(dto.id, snapshot, version.current);
        version.current = res.version;
        savedRef.current = snapshot;
        setSave(tlRef.current === snapshot ? "saved" : "dirty");
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) setSave("conflict");
        else {
          setSave("error");
          toast.error(e instanceof ApiError ? e.message : "Autosave failed. Your edits are still here; it will retry.");
        }
        return false;
      }
    })();
    saving.current = p;
    const ok = await p;
    saving.current = null;
    return ok;
  }, [dto.id]);

  React.useEffect(() => {
    if (save !== "dirty" && save !== "error") return;
    if (tl === savedRef.current) return;
    const h = setTimeout(() => void flush(), save === "error" ? 6000 : 1400);
    return () => clearTimeout(h);
  }, [tl, save, flush]);

  React.useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (tlRef.current !== savedRef.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const reloadFromServer = async () => {
    const fresh = await api.timeline(dto.id);
    version.current = fresh.version;
    savedRef.current = fresh.data;
    past.current = [];
    future.current = [];
    setTl(fresh.data);
    setAssets(fresh.assets ?? {});
    setSelectedId(null);
    setSave("saved");
    void qc.setQueryData(qk.timeline(dto.id), fresh);
    bump();
  };
  const overwrite = async () => {
    try {
      const fresh = await api.timeline(dto.id);
      version.current = fresh.version;
      setSave("dirty");
      toast.success("Saving your version over the newer one");
    } catch {
      toast.error("Could not reach the server.");
    }
  };

  // ----------------------------------------------------------------- playback
  const seek = React.useCallback((ms: number) => clock.set(Math.max(0, Math.min(ms, Math.max(durationRef.current, 0) + 8000))), [clock]);
  React.useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const next = clock.get() + (now - last) * rate;
      last = now;
      const end = durationRef.current;
      if (rate > 0 && next >= end) {
        clock.set(end);
        setPlaying(false);
        setRate(1);
        return;
      }
      if (rate < 0 && next <= 0) {
        clock.set(0);
        setPlaying(false);
        setRate(1);
        return;
      }
      clock.set(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, rate, clock]);

  const togglePlay = React.useCallback(() => {
    if (playing) {
      setPlaying(false);
      setRate(1);
    } else {
      if (clock.get() >= durationRef.current - 20) clock.set(0);
      setRate(1);
      setPlaying(true);
    }
  }, [playing, clock]);

  // Keep the playhead in view while playing.
  React.useEffect(() => {
    if (!playing) return;
    return clock.subscribe(() => {
      const el = scrollRef.current;
      if (!el) return;
      const px = 92 + (clock.get() * pps) / 1000;
      if (px > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = px - 140;
      else if (px < el.scrollLeft + 92) el.scrollLeft = Math.max(0, px - 140);
    });
  }, [playing, clock, pps]);

  // ----------------------------------------------------------------- operations
  const split = React.useCallback(() => {
    const t = clock.get();
    const cur = tlRef.current;
    const targets: string[] = [];
    const sel = findClip(cur, selectedId);
    if (sel && t > sel.clip.startMs && t < clipEnd(sel.clip) && !sel.track.locked) targets.push(sel.clip.id);
    else for (const tr of cur.tracks) if (!tr.locked) for (const c of tr.clips) if (t > c.startMs && t < clipEnd(c)) targets.push(c.id);
    if (!targets.length) {
      toast("Move the playhead over a clip to split it");
      return;
    }
    edit((tt) => ({
      ...tt,
      tracks: tt.tracks.map((tr) => ({
        ...tr,
        clips: tr.clips.flatMap((c) => {
          if (!targets.includes(c.id)) return [c];
          const parts = splitClip(c, Math.round(t), uid());
          return parts ?? [c];
        }),
      })),
    }));
  }, [clock, edit, selectedId]);

  const remove = React.useCallback(() => {
    const sel = findClip(tlRef.current, selectedId);
    if (!sel) return;
    if (sel.track.locked) {
      toast("This track is locked");
      return;
    }
    const gap = clipDur(sel.clip);
    const from = clipEnd(sel.clip);
    edit((t) => ({
      ...t,
      tracks: t.tracks.map((tr) => {
        if (tr.id !== sel.track.id) return tr;
        const without: Track = { ...tr, clips: tr.clips.filter((c) => c.id !== sel.clip.id) };
        return ripple ? rippleTrack(without, from, gap) : without;
      }),
    }));
    setSelectedId(null);
  }, [edit, ripple, selectedId]);

  const toggleTrack = React.useCallback((trackId: string, key: "muted" | "locked") => edit((t) => ({ ...t, tracks: t.tracks.map((tr) => (tr.id === trackId ? { ...tr, [key]: !tr[key] } : tr)) })), [edit]);

  const addAsset = (a: AssetDTO) => {
    setAssets((m) => ({ ...m, [a.id]: a }));
    const id = uid();
    edit((t) => {
      const type = a.kind === "audio" ? "audio" : "video";
      let tracks = t.tracks;
      let track = tracks.find((tr) => tr.type === type);
      if (!track) {
        track = { id: uid(), type, name: type === "audio" ? "Score" : "Picture", muted: false, locked: false, volume: 1, duckUnderDialogue: false, clips: [] };
        tracks = [...tracks, track];
      }
      const startMs = track.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
      let clip: Clip;
      if (a.kind === "audio") clip = { id, type: "audio", startMs, assetId: a.id, inMs: 0, outMs: a.durationMs ?? 10000, volume: 1, fadeInMs: 0, fadeOutMs: 0, role: "music", label: a.title ?? undefined };
      else if (a.kind === "image") clip = { id, type: "image", startMs, assetId: a.id, durationMs: 3000, fit: "cover", motion: "zoom_in", label: a.title ?? undefined };
      else clip = { id, type: "video", startMs, assetId: a.id, inMs: 0, outMs: a.durationMs ?? 5000, speed: 1, volume: 1, useSourceAudio: true, fit: "cover", label: a.title ?? undefined };
      return { ...t, tracks: tracks.map((tr) => (tr.id === track!.id ? { ...tr, clips: [...tr.clips, clip] } : tr)) };
    });
    setSelectedId(id);
  };

  // ----------------------------------------------------------------- hotkeys
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.closest("input, textarea, select, [contenteditable='true'], [role='combobox'], [role='listbox'], [role='dialog']") || el.getAttribute("role") === "slider")) return;
      const mod = e.metaKey || e.ctrlKey;
      const onButton = !!el?.closest("button, a, [role='switch'], [role='checkbox']") && !el?.closest("[role='button'][aria-label*='clip']");
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (mod) {
        return;
      } else if (e.key === " " || e.code === "Space") {
        if (onButton) return;
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === "k") {
        setPlaying(false);
        setRate(1);
      } else if (e.key.toLowerCase() === "l") {
        setRate((r) => (playing && r > 0 ? Math.min(4, r * 2) : 1));
        setPlaying(true);
      } else if (e.key.toLowerCase() === "j") {
        setRate((r) => (playing && r < 0 ? Math.max(-4, r * 2) : -1));
        setPlaying(true);
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        split();
      } else if (e.key === "Backspace" || e.key === "Delete") {
        if (selectedId) {
          e.preventDefault();
          remove();
        }
      } else if (e.key === "+" || e.key === "=") setPps((p) => Math.min(400, Math.round(p * 1.25)));
      else if (e.key === "-" || e.key === "_") setPps((p) => Math.max(6, Math.round(p / 1.25)));
      else if (e.key === "ArrowLeft") {
        if (onButton && el?.closest("[role='slider']")) return;
        seek(clock.get() - (e.shiftKey ? 1000 : 1000 / fps));
      } else if (e.key === "ArrowRight") {
        if (onButton && el?.closest("[role='slider']")) return;
        seek(clock.get() + (e.shiftKey ? 1000 : 1000 / fps));
      } else if (e.key === "Home") seek(0);
      else if (e.key === "End") seek(durationRef.current);
      else if (e.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clock, fps, playing, redo, remove, seek, selectedId, split, togglePlay, undo]);

  const onWheel = (e: React.WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    setPps((p) => Math.max(6, Math.min(400, Math.round(p * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))));
  };

  const { ref: fitRef, box } = useFit(tl.width / tl.height);
  const empty = tl.tracks.every((t) => t.clips.length === 0);
  const canUndo = hist.u > 0;
  const canRedo = hist.r > 0;
  const selected = findClip(tl, selectedId);
  const inspector = <Inspector timeline={tl} assets={assets} selectedId={selectedId} productionId={dto.productionId} onEdit={edit} onToggleTrack={toggleTrack} />;

  return (
    <div className="flex h-[calc(100dvh-60px)] min-h-[700px] flex-col overflow-hidden md:h-full">
      {/* top bar */}
      <header className="flex flex-none flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-2">
        <Button variant="ghost" size="icon-sm" asChild aria-label="Back">
          <Link href={dto.productionId ? `/app/director/${dto.productionId}` : "/app/library"}><ArrowLeft /></Link>
        </Button>
        <h1 className="t-title max-w-[22ch] flex-none truncate text-[15px]">{dto.name}</h1>
        <SaveBadge state={save} onRetry={() => void flush()} />
        <span className="mx-1 h-5 w-px flex-none bg-border" />
        <Tool label="Undo" kbd="Cmd Z" onClick={undo} disabled={!canUndo}><Undo2 /></Tool>
        <Tool label="Redo" kbd="Shift Cmd Z" onClick={redo} disabled={!canRedo}><Redo2 /></Tool>
        <Tool label="Split at playhead" kbd="S" onClick={split}><Scissors /></Tool>
        <Tool label="Delete clip" kbd="Backspace" onClick={remove} disabled={!selected}><Trash2 /></Tool>
        <label className="flex flex-none items-center gap-1.5 whitespace-nowrap px-1 text-xs text-muted">
          Ripple <Switch checked={ripple} onCheckedChange={setRipple} aria-label="Ripple delete" />
        </label>
        <span className="mx-1 h-5 w-px flex-none bg-border" />
        <AddMedia onAdd={addAsset} />
        <span className="ml-auto" />
        <Tool label="Zoom out" kbd="-" onClick={() => setPps((p) => Math.max(6, Math.round(p / 1.25)))}><ZoomOut /></Tool>
        <Tool label="Zoom in" kbd="+" onClick={() => setPps((p) => Math.min(400, Math.round(p * 1.25)))}><ZoomIn /></Tool>
        <Button variant="outline" size="sm" className="flex-none" onClick={() => setRenderOpen("preview")} disabled={empty}>Render preview</Button>
        <Button variant="primary" size="sm" className="flex-none" onClick={() => setRenderOpen("export")} disabled={empty}>Export</Button>
      </header>

      {/* monitor + inspector */}
      <div className="grid min-h-0 flex-[1_1_0] lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-h-0 min-w-0 flex-col bg-black">
          <div ref={fitRef} className="relative min-h-[140px] flex-1 p-2">
            <div className="absolute inset-2 grid place-items-center">
              <div style={{ width: box.w || undefined, height: box.h || undefined }} className="[container-type:inline-size]">
                <Monitor timeline={tl} assets={assets} clock={clock} playing={playing} rate={rate} className="size-full" />
              </div>
            </div>
            {empty ? <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted">Nothing on the timeline yet. Use Add media.</div> : null}
          </div>
          <Transport clock={clock} duration={duration} fps={fps} playing={playing} rate={rate} onToggle={togglePlay} onSeek={seek} onInspector={() => setInspectorOpen(true)} />
        </div>
        <aside className="hidden min-h-0 overflow-y-auto border-l border-border lg:block" aria-label="Inspector">{inspector}</aside>
      </div>

      {/* tracks */}
      <div ref={scrollRef} onWheel={onWheel} className="relative h-[clamp(200px,34%,320px)] flex-none overflow-auto border-t border-border bg-background" aria-label="Timeline">
        <TrackView
          timeline={tl}
          assets={assets}
          clock={clock}
          selectedId={selectedId}
          pps={pps}
          durationMs={duration}
          onSelect={setSelectedId}
          onBegin={begin}
          onUpdate={update}
          onSeek={seek}
          onToggleTrack={toggleTrack}
        />
      </div>

      <Sheet open={inspectorOpen} onOpenChange={setInspectorOpen}>
        <SheetContent className="p-0">
          <SheetTitle className="px-4 pt-4 text-[15px]">Inspector</SheetTitle>
          {inspector}
        </SheetContent>
      </Sheet>

      <RenderDialog key={renderKey} open={renderOpen !== null} onOpenChange={(o) => !o && setRenderOpen(null)} timelineId={dto.id} preview={renderOpen === "preview"} beforeRender={flush} />

      <Dialog open={save === "conflict"} onOpenChange={() => {}}>
        <DialogContent size="sm" hideClose onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>This timeline changed somewhere else</DialogTitle>
            <DialogDescription>The Director or another tab saved a newer version. Reload to see it, or keep your edits and save over it.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => void overwrite()}>Keep my edits</Button>
            <Button variant="primary" onClick={() => void reloadFromServer().catch(() => toast.error("Could not reload."))}>Reload the newer version</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Tool({ label, kbd, onClick, disabled, children }: { label: string; kbd?: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <Tooltip content={<span className="flex items-center gap-2">{label}{kbd ? <Kbd>{kbd}</Kbd> : null}</span>}>
      <span className="flex-none">
        <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} disabled={disabled}>{children}</Button>
      </span>
    </Tooltip>
  );
}

function SaveBadge({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  const map: Record<SaveState, { text: string; cls: string }> = {
    saved: { text: "Saved", cls: "text-subtle" },
    dirty: { text: "Unsaved changes", cls: "text-muted" },
    saving: { text: "Saving", cls: "text-muted" },
    error: { text: "Not saved", cls: "text-danger" },
    conflict: { text: "Out of date", cls: "text-danger" },
  };
  const s = map[state];
  return (
    <span className={cn("flex flex-none items-center gap-1 whitespace-nowrap text-xs", s.cls)} role="status">
      {state === "saved" ? <Check className="size-3" aria-hidden /> : null}
      {s.text}
      {state === "error" ? <button type="button" onClick={onRetry} className="underline">Retry</button> : null}
    </span>
  );
}

function Transport({ clock, duration, fps, playing, rate, onToggle, onSeek, onInspector }: { clock: Clock; duration: number; fps: number; playing: boolean; rate: number; onToggle: () => void; onSeek: (ms: number) => void; onInspector: () => void }) {
  const t = useClock(clock);
  return (
    <div className="flex flex-none items-center gap-1 border-t border-border bg-background px-2 py-1.5">
      <Button variant="ghost" size="icon-sm" aria-label="Go to start" onClick={() => onSeek(0)}><SkipBack /></Button>
      <Button variant="secondary" size="icon-sm" aria-label={playing ? "Pause" : "Play"} onClick={onToggle}>{playing ? <Pause /> : <Play />}</Button>
      <Button variant="ghost" size="icon-sm" aria-label="Go to end" onClick={() => onSeek(duration)}><SkipForward /></Button>
      <span className="t-data ml-2 text-[13px] text-fg">{timecode(t, fps)}</span>
      <span className="t-data text-[13px] text-subtle">/ {timecode(duration, fps)}</span>
      {playing && rate !== 1 ? <span className="ml-2 rounded-[3px] bg-surface-2 px-1.5 text-xs text-fg">{rate}x</span> : null}
      <span className="ml-auto hidden text-xs text-subtle xl:block">Space play, J K L shuttle, S split</span>
      <Button variant="outline" size="xs" className="ml-auto lg:hidden" onClick={onInspector}><SlidersHorizontal /> Inspector</Button>
    </div>
  );
}
