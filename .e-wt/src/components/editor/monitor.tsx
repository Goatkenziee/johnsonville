"use client";
import * as React from "react";
import type { AssetDTO } from "@/lib/api/types";
import type { AudioClip, ImageClip, Timeline, VideoClip, Clip } from "@/lib/timeline/schema";
import { cn } from "@/lib/utils";
import { Clock, useClock } from "./clock";
import { clipEnd } from "./model";

interface Props {
  timeline: Timeline;
  assets: Record<string, AssetDTO>;
  clock: Clock;
  playing: boolean;
  rate: number;
  className?: string;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

function filterFor(c: VideoClip | ImageClip): string | undefined {
  const k = c.color;
  if (!k) return undefined;
  const parts: string[] = [];
  if (k.brightness) parts.push(`brightness(${1 + k.brightness})`);
  if (k.contrast !== undefined) parts.push(`contrast(${k.contrast})`);
  if (k.saturation !== undefined) parts.push(`saturate(${k.saturation})`);
  if (k.temperature) parts.push(`sepia(${Math.abs(k.temperature) * 0.35}) hue-rotate(${k.temperature < 0 ? 170 : -10}deg)`);
  return parts.length ? parts.join(" ") : undefined;
}

/**
 * Preview: plays the timeline's picture clips in sequence with two alternating <video>
 * elements (the next clip is preloaded in the idle one so there is no gap), plus the audio
 * clips and the caption / title overlays. The playhead lives in `clock`.
 */
export function Monitor({ timeline, assets, clock, playing, rate, className }: Props) {
  const vidA = React.useRef<HTMLVideoElement>(null);
  const vidB = React.useRef<HTMLVideoElement>(null);
  const slots = React.useRef<{ a: string | null; b: string | null }>({ a: null, b: null });
  const audios = React.useRef(new Map<string, HTMLAudioElement>());
  const [imageClip, setImageClip] = React.useState<ImageClip | null>(null);
  const [front, setFront] = React.useState<"a" | "b" | null>(null);
  const [frontFilter, setFrontFilter] = React.useState<string | undefined>();
  const frontRef = React.useRef<"a" | "b" | null>(null);
  const tlRef = React.useRef(timeline);
  const assetsRef = React.useRef(assets);
  const playingRef = React.useRef(playing);
  const rateRef = React.useRef(rate);
  React.useLayoutEffect(() => {
    tlRef.current = timeline;
    assetsRef.current = assets;
    playingRef.current = playing;
    rateRef.current = rate;
  });

  const sync = React.useCallback(() => {
    const tl = tlRef.current;
    const t = clock.get();
    const as = assetsRef.current;
    const isPlaying = playingRef.current && rateRef.current > 0;

    const pictures: Array<VideoClip | ImageClip> = [];
    for (const tr of tl.tracks) {
      if (tr.type !== "video") continue;
      for (const c of tr.clips) if (c.type === "video" || c.type === "image") pictures.push(c);
    }
    pictures.sort((x, y) => x.startMs - y.startMs);
    const active = pictures.find((c) => c.startMs <= t && t < clipEnd(c)) ?? null;
    const next = pictures.find((c) => c.startMs > t && c.type === "video") ?? null;

    const els = { a: vidA.current, b: vidB.current };
    const assign = (key: "a" | "b", clip: VideoClip) => {
      const el = els[key];
      const a = as[clip.assetId];
      if (!el || !a) return;
      if (slots.current[key] !== clip.id) {
        slots.current[key] = clip.id;
        el.src = a.url;
        el.preload = "auto";
        el.load();
      }
    };

    let newFront: "a" | "b" | null = null;
    let img: ImageClip | null = null;
    if (active?.type === "video") {
      let key: "a" | "b" | null = slots.current.a === active.id ? "a" : slots.current.b === active.id ? "b" : null;
      if (!key) {
        key = frontRef.current === "a" ? "b" : "a";
        assign(key, active);
      }
      newFront = key;
      const el = els[key];
      if (el) {
        const expected = (active.inMs + (t - active.startMs) * active.speed) / 1000;
        const drift = Math.abs(el.currentTime - expected);
        if (el.readyState >= 1 && (drift > 0.35 || (!isPlaying && drift > 0.03))) {
          try {
            el.currentTime = expected;
          } catch {
            /* not seekable yet */
          }
        }
        el.playbackRate = active.speed;
        const trk = tl.tracks.find((x) => x.clips.some((c) => c.id === active.id));
        el.muted = !active.useSourceAudio || !!trk?.muted;
        el.volume = clamp01(active.volume * (trk?.volume ?? 1));
        if (isPlaying && el.paused) void el.play().catch(() => {});
        if (!isPlaying && !el.paused) el.pause();
      }
    } else if (active?.type === "image") {
      img = active;
    }

    // Preload the upcoming clip in the idle element.
    const idle: "a" | "b" = newFront === "a" ? "b" : "a";
    if (next && next.type === "video" && next.startMs - t < 6000 && slots.current[idle] !== next.id && slots.current[newFront ?? "a"] !== next.id) assign(idle, next);
    const idleEl = els[idle];
    if (idleEl && !idleEl.paused) idleEl.pause();

    if (newFront !== frontRef.current) {
      frontRef.current = newFront;
      setFront(newFront);
    }
    const f = active ? filterFor(active) : undefined;
    setFrontFilter((prev) => (prev === f ? prev : f));
    setImageClip((prev) => (prev?.id === img?.id ? prev : img));

    // Audio clips.
    const live = new Set<string>();
    for (const tr of tl.tracks) {
      if (tr.type !== "audio") continue;
      for (const c of tr.clips as AudioClip[]) {
        if (c.type !== "audio") continue;
        const on = !tr.muted && c.startMs <= t && t < clipEnd(c);
        if (!on) continue;
        const a = as[c.assetId];
        if (!a) continue;
        live.add(c.id);
        let el = audios.current.get(c.id);
        if (!el) {
          el = new Audio();
          el.preload = "auto";
          el.src = a.url;
          audios.current.set(c.id, el);
        }
        const pos = (c.inMs + (t - c.startMs)) / 1000;
        if (Math.abs(el.currentTime - pos) > 0.35 || (!isPlaying && Math.abs(el.currentTime - pos) > 0.05)) {
          try {
            el.currentTime = pos;
          } catch {
            /* ignore */
          }
        }
        const into = t - c.startMs;
        const left = clipEnd(c) - t;
        const fade = Math.min(c.fadeInMs > 0 ? Math.min(1, into / c.fadeInMs) : 1, c.fadeOutMs > 0 ? Math.min(1, left / c.fadeOutMs) : 1);
        el.volume = clamp01(c.volume * tr.volume * fade);
        if (isPlaying && el.paused) void el.play().catch(() => {});
        if (!isPlaying && !el.paused) el.pause();
      }
    }
    for (const [id, el] of audios.current) {
      if (!live.has(id) && !el.paused) el.pause();
    }
  }, [clock]);

  React.useEffect(() => {
    sync();
    return clock.subscribe(sync);
  }, [clock, sync]);
  React.useEffect(() => {
    sync();
  }, [timeline, assets, playing, rate, sync]);

  React.useEffect(() => {
    const map = audios.current;
    const a = vidA.current;
    const b = vidB.current;
    return () => {
      for (const el of map.values()) {
        el.pause();
        el.removeAttribute("src");
      }
      map.clear();
      a?.pause();
      b?.pause();
    };
  }, []);

  const imgAsset = imageClip ? assets[imageClip.assetId] : null;
  const aspect = `${timeline.width} / ${timeline.height}`;

  return (
    <div className={cn("relative mx-auto max-h-full max-w-full overflow-hidden bg-black", className)} style={{ aspectRatio: aspect, background: timeline.background }}>
      {(["a", "b"] as const).map((k) => (
        <video
          key={k}
          ref={k === "a" ? vidA : vidB}
          playsInline
          preload="auto"
          className={cn("absolute inset-0 size-full", front === k ? "opacity-100" : "opacity-0")}
          style={{ objectFit: "contain", filter: front === k ? frontFilter : undefined }}
        />
      ))}
      {imageClip && imgAsset ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imgAsset.url} alt="" className="absolute inset-0 size-full" style={{ objectFit: imageClip.fit === "cover" ? "cover" : "contain", filter: filterFor(imageClip) }} />
      ) : null}
      <Overlays timeline={timeline} clock={clock} />
    </div>
  );
}

function Overlays({ timeline, clock }: { timeline: Timeline; clock: Clock }) {
  const t = useClock(clock);
  const texts: Clip[] = [];
  for (const tr of timeline.tracks) {
    if (tr.type !== "subtitle" && tr.type !== "text") continue;
    for (const c of tr.clips) if (c.startMs <= t && t < clipEnd(c)) texts.push(c);
  }
  if (!texts.length) return null;
  return (
    <div className="pointer-events-none absolute inset-0">
      {texts.map((c) =>
        c.type === "subtitle" ? (
          <div key={c.id} className="absolute inset-x-[6%] bottom-[7%] text-center text-[clamp(11px,2.2cqw,22px)] font-semibold leading-tight text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">
            {c.speaker ? <span className="mr-1 opacity-70">{c.speaker}:</span> : null}
            {c.text}
          </div>
        ) : c.type === "text" ? (
          <div
            key={c.id}
            className={cn(
              "absolute inset-x-[6%] text-center font-bold text-white [text-shadow:0_1px_4px_rgba(0,0,0,0.8)]",
              c.position === "top" ? "top-[8%]" : c.position === "bottom" ? "bottom-[14%]" : c.position === "lower-left" ? "bottom-[12%] text-left" : "top-1/2 -translate-y-1/2",
              c.style === "lower-third" ? "text-[clamp(11px,2.4cqw,24px)]" : "text-[clamp(14px,4cqw,40px)]",
            )}
          >
            {c.text}
          </div>
        ) : null,
      )}
    </div>
  );
}

