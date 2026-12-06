"use client";
import * as React from "react";
import type Hls from "hls.js";
import { Maximize, Minimize, Pause, Play, Radio, Volume2, VolumeX } from "lucide-react";
import { cn, timecode } from "@/lib/utils";

export interface ChannelPlayerProps {
  /** HLS EVENT playlist of the live channel. */
  playlistUrl?: string | null;
  /** The channel is still airing (no ENDLIST yet). */
  live?: boolean;
  /** MP4 used when there is no playlist or HLS fails (latest episode render). */
  fallbackSrc?: string | null;
  poster?: string | null;
  /** CSS aspect ratio of the stage, e.g. "2.39 / 1". The picture is letterboxed inside. */
  aspect?: string;
  /** Top-left label next to the tally, e.g. "Episode 3: The Tide Table". */
  label?: React.ReactNode;
  /** Top-right slot. */
  topRight?: React.ReactNode;
  /** Shown centered when there is nothing to play. */
  empty?: React.ReactNode;
  autoPlay?: boolean;
  className?: string;
  /** Max height of the stage (e.g. in the studio). */
  maxHeight?: number | string;
}

type Source = { kind: "hls"; url: string } | { kind: "mp4"; url: string } | null;

/**
 * The live channel player: hls.js on the channel's EVENT playlist (native HLS on Safari),
 * falling back to the latest episode MP4. Masking letterbox, on-air tally, timecode,
 * buffered-ahead bar. Starts muted so autoplay works; the viewer unmutes.
 */
export function ChannelPlayer({
  playlistUrl,
  live = false,
  fallbackSrc,
  poster,
  aspect = "16 / 9",
  label,
  topRight,
  empty,
  autoPlay = true,
  className,
  maxHeight,
}: ChannelPlayerProps) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const hlsRef = React.useRef<Hls | null>(null);
  const [failedUrl, setFailedUrl] = React.useState<string | null>(null);
  const hlsFailed = !!playlistUrl && failedUrl === playlistUrl;
  const setHlsFailed = (v: boolean) => setFailedUrl(v ? (playlistUrl ?? null) : null);
  const [playing, setPlaying] = React.useState(false);
  const [muted, setMuted] = React.useState(true);
  const [time, setTime] = React.useState(0);
  const [duration, setDuration] = React.useState(0);
  const [bufferedEnd, setBufferedEnd] = React.useState(0);
  const [atEdge, setAtEdge] = React.useState(true);
  const [full, setFull] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // While playing, the title bar and controls fade out after a moment without input, so they
  // never sit on the picture (or on text burned into it) longer than needed.
  const [idle, setIdle] = React.useState(false);
  const idleTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerType = React.useRef("mouse");
  const tapWoke = React.useRef(false);
  const wake = React.useCallback(() => {
    setIdle(false);
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), 2500);
  }, []);
  React.useEffect(() => () => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
  }, []);

  const source: Source = playlistUrl && !hlsFailed ? { kind: "hls", url: playlistUrl } : fallbackSrc ? { kind: "mp4", url: fallbackSrc } : null;
  const isLive = source?.kind === "hls" && live;

  // Attach the source.
  React.useEffect(() => {
    const video = videoRef.current;
    if (!video || !source) return;
    setError(null);
    let cancelled = false;
    if (source.kind === "mp4") {
      video.src = source.url;
      if (autoPlay) void video.play().catch(() => {});
      return () => {
        video.removeAttribute("src");
        video.load();
      };
    }
    // Native HLS (Safari) first.
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = source.url;
      if (autoPlay) void video.play().catch(() => {});
      return () => {
        video.removeAttribute("src");
        video.load();
      };
    }
    void import("hls.js").then(({ default: HlsCtor }) => {
      if (cancelled) return;
      if (!HlsCtor.isSupported()) {
        setHlsFailed(true);
        return;
      }
      const hls = new HlsCtor({
        // EVENT playlist: stay a few segments behind the live edge, keep a long back buffer
        // so viewers can scrub back into earlier episodes.
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 10,
        backBufferLength: 600,
        maxBufferLength: 30,
        enableWorker: true,
        lowLatencyMode: false,
      });
      hlsRef.current = hls;
      hls.on(HlsCtor.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        hlsRef.current = null;
        if (fallbackSrc) setHlsFailed(true);
        else setError("The channel is not reachable right now.");
      });
      hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
        if (autoPlay) void video.play().catch(() => {});
      });
      hls.loadSource(source.url);
      hls.attachMedia(video);
    });
    return () => {
      cancelled = true;
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source?.kind, source?.url]);


  React.useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === wrapRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const onTime = () => {
    const v = videoRef.current;
    if (!v) return;
    setTime(v.currentTime);
    const d = Number.isFinite(v.duration) ? v.duration : v.seekable.length ? v.seekable.end(v.seekable.length - 1) : 0;
    setDuration(d);
    let end = 0;
    for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 0.5) end = Math.max(end, v.buffered.end(i));
    setBufferedEnd(end);
    const edge = v.seekable.length ? v.seekable.end(v.seekable.length - 1) : d;
    setAtEdge(edge - v.currentTime < 20);
  };

  const toggle = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  };
  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  };
  const goLive = () => {
    const v = videoRef.current;
    if (!v) return;
    const pos = hlsRef.current?.liveSyncPosition;
    v.currentTime = pos ?? (v.seekable.length ? v.seekable.end(v.seekable.length - 1) - 6 : v.currentTime);
    void v.play().catch(() => {});
  };
  const toggleFull = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.().catch(() => {});
  };
  const seekTo = (frac: number) => {
    const v = videoRef.current;
    if (!v || !duration) return;
    v.currentTime = Math.max(0, Math.min(duration - 0.1, frac * duration));
  };

  const onKey = (e: React.KeyboardEvent) => {
    wake();
    if (e.target !== e.currentTarget) return;
    if (e.key === " " || e.key === "k") {
      e.preventDefault();
      toggle();
    } else if (e.key === "m") toggleMute();
    else if (e.key === "f") toggleFull();
    else if (e.key === "ArrowLeft" && videoRef.current) videoRef.current.currentTime -= 5;
    else if (e.key === "ArrowRight" && videoRef.current) videoRef.current.currentTime += 5;
  };

  const playedPct = duration ? (time / duration) * 100 : 0;
  const aheadPct = duration ? (Math.min(bufferedEnd, duration) / duration) * 100 : 0;
  const chromeHidden = playing && idle && !error;
  // Keyboard focus inside the player always shows the chrome.
  const chrome = cn(
    "transition-opacity duration-200 ease-[var(--ease-standard)] group-has-[:focus-visible]/player:opacity-100",
    chromeHidden && "opacity-0",
  );

  return (
    <div
      ref={wrapRef}
      tabIndex={0}
      role="region"
      aria-label={isLive ? "Live channel player" : "Player"}
      onKeyDown={onKey}
      onFocus={wake}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse") wake();
      }}
      onPointerDown={(e) => {
        pointerType.current = e.pointerType;
        // On touch, the first tap on hidden controls only shows them.
        tapWoke.current = e.pointerType !== "mouse" && chromeHidden;
        wake();
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") setIdle(true);
      }}
      className={cn(
        "group/player relative w-full overflow-hidden bg-black text-fg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        full && "flex items-center justify-center",
        chromeHidden && "cursor-none",
        className,
      )}
      style={full ? undefined : { aspectRatio: aspect, maxHeight }}
    >
      {source ? (
        <video
          ref={videoRef}
          poster={poster ?? undefined}
          muted={muted}
          playsInline
          onClick={() => {
            if (tapWoke.current) tapWoke.current = false;
            else toggle();
          }}
          onPlay={() => {
            setPlaying(true);
            wake();
          }}
          onPause={() => setPlaying(false)}
          onTimeUpdate={onTime}
          onProgress={onTime}
          onLoadedMetadata={onTime}
          onError={() => {
            if (source.kind === "hls" && fallbackSrc) setHlsFailed(true);
            else setError("This video could not be played.");
          }}
          className="absolute inset-0 size-full bg-black object-contain"
        />
      ) : poster ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={poster} alt="" className="absolute inset-0 size-full object-contain opacity-60" />
      ) : null}

      {!source || error ? (
        <div className="absolute inset-0 z-[5] grid place-items-center p-6 text-center">
          <div className="flex max-w-sm flex-col items-center gap-2 text-sm text-muted">
            <Radio className="size-5 text-subtle" aria-hidden />
            {error ?? empty ?? "Nothing is playing yet."}
          </div>
        </div>
      ) : null}

      {/* top overlays */}
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 z-[8] flex items-start justify-between gap-3 bg-gradient-to-b from-black/95 via-black/70 to-transparent px-3.5 pb-8 pt-2.5 text-xs font-semibold",
          chrome,
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {isLive ? (
            <span className="inline-flex flex-none items-center gap-2">
              <span className="tally-dot is-live size-2" aria-hidden />
              On air
            </span>
          ) : source ? (
            <span className="flex-none text-muted">Replay</span>
          ) : null}
          {label ? <span className="truncate font-medium text-muted">{label}</span> : null}
        </div>
        {topRight ? (
          <div className={cn("flex flex-none items-center gap-2 font-medium text-muted", !chromeHidden && "pointer-events-auto")}>{topRight}</div>
        ) : null}
      </div>

      {/* bottom controls */}
      {source && !error ? (
        <div
          className={cn(
            "absolute inset-x-0 bottom-0 z-[8] bg-gradient-to-t from-black/95 via-black/70 to-transparent px-3.5 pb-1.5 pt-10",
            chrome,
            chromeHidden && "pointer-events-none",
          )}
        >
          <div
            className="relative h-[3px] cursor-pointer bg-fg/20"
            role="slider"
            tabIndex={0}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(time)}
            aria-valuetext={timecode(time * 1000)}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              seekTo((e.clientX - r.left) / r.width);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") seekTo((time - 5) / (duration || 1));
              if (e.key === "ArrowRight") seekTo((time + 5) / (duration || 1));
            }}
          >
            <div
              className="absolute inset-y-0 left-0 bg-[repeating-linear-gradient(90deg,rgb(243_238_230/0.38)_0_6px,transparent_6px_8px)]"
              style={{ width: `${aheadPct}%` }}
              title="Buffered ahead"
            />
            <div className="absolute inset-y-0 left-0 bg-fg" style={{ width: `${playedPct}%` }} />
            <div className="absolute -top-1 h-[11px] w-0.5 bg-accent" style={{ left: `${playedPct}%` }} />
          </div>
          <div className="mt-1 flex items-center gap-1">
            <CtrlButton label={playing ? "Pause" : "Play"} onClick={toggle}>
              {playing ? <Pause /> : <Play />}
            </CtrlButton>
            <CtrlButton label={muted ? "Unmute" : "Mute"} onClick={toggleMute}>
              {muted ? <VolumeX /> : <Volume2 />}
            </CtrlButton>
            <span className="ml-1 text-xs text-muted">
              <span className="t-data text-[12.5px] text-fg">{timecode(time * 1000)}</span>
              {duration ? <span className="t-data"> of {timecode(duration * 1000)}</span> : null}
            </span>
            {isLive && !atEdge ? (
              <button
                type="button"
                onClick={goLive}
                className="ml-2 inline-flex h-6 items-center gap-1.5 rounded-md border border-border-strong px-2 text-[11.5px] font-semibold text-fg hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="tally-dot size-1.5" aria-hidden />
                Go live
              </button>
            ) : null}
            <span className="ml-auto" />
            <CtrlButton label={full ? "Exit full screen" : "Full screen"} onClick={toggleFull}>
              {full ? <Minimize /> : <Maximize />}
            </CtrlButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CtrlButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-black/50 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4"
    >
      {children}
    </button>
  );
}
