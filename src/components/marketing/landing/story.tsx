"use client";
import * as React from "react";
import { useMotionValueEvent, useScroll } from "motion/react";
import { PrintFrame, type PrintState } from "@/components/media/print-frame";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "../media";
import type { ShowcaseMedia } from "../types";

/*
 * "One line -> a movie that keeps going": a pinned stage (~520vh) whose layers are driven by
 * CSS custom properties written straight to the DOM from the scroll position (no React render
 * per frame). React only re-renders on discrete changes (step, a frame's print state, the clip
 * under the playhead). Reduced motion renders every step statically instead.
 */

const PROMPT =
  "A lighthouse keeper finds a radio that only plays tomorrow's weather.";

const STEPS = [
  {
    title: "You write one line.",
    body: "A premise, a mood, a title. That is the whole brief.",
  },
  {
    title: "The Director writes the story.",
    body: "Title, logline, cast with reference sheets, and the rules of the world.",
  },
  {
    title: "It boards every scene.",
    body: "Each scene is broken into shots with framing, camera move and the model that suits it.",
  },
  {
    title: "Every shot is generated and checked.",
    body: "Takes that fail the check are redone at no cost to you.",
  },
  {
    title: "It cuts the episode.",
    body: "Picture, dialogue, music and captions land on a real timeline you can open and change.",
  },
  {
    title: "Episode 1 goes on air.",
    body: "Your channel starts playing while the next episodes are already in production.",
  },
];
/** Scroll progress where each step starts. */
const STEP_AT = [0, 0.13, 0.29, 0.41, 0.61, 0.8];

type Vars = Record<
  "type" | "pOut" | "bIn" | "bOut" | "dIn" | "tl" | "m" | "ph" | "air" | "ep",
  number
>;

const seg = (p: number, a: number, b: number) =>
  Math.max(0, Math.min(1, (p - a) / (b - a)));

function varsAt(p: number): Vars {
  return {
    type: seg(p, 0.01, 0.1),
    pOut: seg(p, 0.12, 0.2),
    bIn: seg(p, 0.14, 0.25),
    bOut: seg(p, 0.27, 0.34),
    dIn: seg(p, 0.29, 0.4),
    tl: seg(p, 0.6, 0.67),
    m: seg(p, 0.61, 0.71),
    ph: seg(p, 0.69, 0.8),
    air: seg(p, 0.8, 0.87),
    ep: seg(p, 0.87, 0.98),
  };
}
const DEV: [number, number] = [0.41, 0.6];

interface Discrete {
  step: number;
  chars: number;
  /** Per-frame develop progress, quantized (0 = queued, 1 = printed). */
  dev: number[];
  play: number;
  ep: number;
}

function discreteAt(p: number): Discrete {
  const v = varsAt(p);
  const d = seg(p, DEV[0], DEV[1]);
  let step = 0;
  STEP_AT.forEach((s, i) => {
    if (p >= s) step = i;
  });
  return {
    step,
    chars: Math.round(v.type * PROMPT.length),
    dev: Array.from(
      { length: 8 },
      (_, i) =>
        Math.round(Math.max(0, Math.min(1, (d * 9.5 - i) / 1.5)) * 20) / 20,
    ),
    play: Math.min(7, Math.floor(v.ph * 8)),
    ep: Math.round(v.ep * 50) / 50,
  };
}

function cssVars(v: Vars): React.CSSProperties {
  const out: Record<string, string | number> = {};
  for (const [k, n] of Object.entries(v)) out[`--${k}`] = n;
  return out as React.CSSProperties;
}

/* --------------------------------------------------------------------------- geometry */

function useSize<T extends HTMLElement>(): [
  React.RefObject<T | null>,
  { w: number; h: number },
] {
  const ref = React.useRef<T>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      if (!e) return;
      const w = Math.round(e.contentRect.width);
      const h = Math.round(e.contentRect.height);
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

function geometry(W: number, H: number) {
  const narrow = W < 560;
  const pad = Math.round(Math.max(14, W * 0.035));
  const gap = 6;
  const cols = narrow ? 2 : 4;
  const rows = 8 / cols;
  const top = H * (narrow ? 0.17 : 0.2);
  let fw = (W - 2 * pad - (cols - 1) * gap) / cols;
  let fh = (fw * 9) / 16;
  const maxGridH = H - top - pad;
  if (rows * fh + (rows - 1) * gap > maxGridH) {
    fh = (maxGridH - (rows - 1) * gap) / rows;
    fw = (fh * 16) / 9;
  }
  const gridW = cols * fw + (cols - 1) * gap;
  const gx0 = (W - gridW) / 2;
  const grid = Array.from({ length: 8 }, (_, i) => ({
    x: gx0 + (i % cols) * (fw + gap),
    y: top + Math.floor(i / cols) * (fh + gap),
  }));

  const labelW = narrow ? 64 : 92;
  const trackTop = H * (narrow ? 0.46 : 0.55);
  const tracksH = narrow
    ? Math.min(H - trackTop - pad, 210)
    : H - trackTop - pad;
  const rowGap = narrow ? 4 : 6;
  const picH = Math.min(
    tracksH * 0.34,
    (((W - 2 * pad - labelW - 14) / 8) * 9) / 16,
  );
  const clipW = (picH * 16) / 9;
  const smallH = (tracksH - picH - 3 * rowGap) / 3;
  const x0 = pad + labelW;
  const clips = Array.from({ length: 8 }, (_, i) => ({
    x: x0 + i * (clipW + 2),
    y: trackTop,
  }));
  const spanW = 8 * clipW + 14;

  let mh = trackTop - 14 - pad;
  let mw = (mh * 16) / 9;
  if (mw > W - 2 * pad) {
    mw = W - 2 * pad;
    mh = (mw * 9) / 16;
  }
  const monitor = { x: (W - mw) / 2, y: pad, w: mw, h: mh };
  let Fw = W;
  let Fh = (W * 9) / 16;
  if (Fh > H) {
    Fh = H;
    Fw = (H * 16) / 9;
  }
  const full = { x: (W - Fw) / 2, y: (H - Fh) / 2, w: Fw, h: Fh };

  const cardGap = narrow ? 8 : 12;
  const cardsTop = H * (narrow ? 0.18 : 0.21);
  const cards = narrow
    ? Array.from({ length: 3 }, (_, i) => {
        const ch = (H - cardsTop - pad - 2 * cardGap) / 3;
        return {
          x: pad,
          y: cardsTop + i * (ch + cardGap),
          w: W - 2 * pad,
          h: ch,
        };
      })
    : Array.from({ length: 3 }, (_, i) => {
        const cw = (W - 2 * pad - 2 * cardGap) / 3;
        return {
          x: pad + i * (cw + cardGap),
          y: cardsTop,
          w: cw,
          h: Math.min(H - cardsTop - pad, cw * 0.92),
        };
      });

  return {
    narrow,
    pad,
    fw,
    fh,
    grid,
    clips,
    labelW,
    trackTop,
    tracksH,
    rowGap,
    picH,
    smallH,
    x0,
    spanW,
    monitor,
    full,
    cards,
  };
}

/* --------------------------------------------------------------------------- canvas */

function Media({
  m,
  className,
}: {
  m: ShowcaseMedia | undefined;
  className?: string;
}) {
  if (!m?.poster) return <div className={cn("bg-surface", className)} />;
  return (
    // Posters are pre-sized stills from the showcase manifest; next/image adds nothing here.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={m.poster}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      className={cn("block object-cover", className)}
    />
  );
}

const CAST = [
  { name: "Ines Okoro", role: "The keeper" },
  { name: "Tomas Vale", role: "Her brother, on the mainland" },
  { name: "The Voice", role: "Reads the forecast at 4:12" },
];

function BibleCard({
  i,
  rect,
  narrow,
  media,
}: {
  i: number;
  rect: { x: number; y: number; w: number; h: number };
  narrow: boolean;
  media: ShowcaseMedia[];
}) {
  const k = `clamp(0, calc(var(--bIn) * 1.9 - ${i * 0.42}), 1)`;
  return (
    <div
      className="absolute overflow-hidden rounded-[8px] border border-border-strong bg-surface p-[clamp(10px,1.6vw,18px)] will-change-transform"
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.w,
        height: rect.h,
        ["--k" as string]: k,
        opacity: `calc(var(--k) * (1 - var(--bOut)))`,
        transform: `translate3d(0, calc((1 - var(--k)) * 36px + var(--bOut) * 30px), 0) scale(calc(1 - var(--bOut) * 0.08))`,
      }}
    >
      {i === 0 ? (
        <div className="flex h-full flex-col">
          <p className="text-[11.5px] font-semibold text-subtle">Series</p>
          <p
            className={cn(
              "t-title mt-1.5",
              narrow ? "text-[17px]" : "text-[clamp(18px,1.9vw,28px)]",
            )}
          >
            The Weather Station
          </p>
          <p
            className={cn(
              "t-script mt-2 text-muted",
              narrow
                ? "line-clamp-2 text-[11.5px] leading-snug"
                : "text-[clamp(11px,1vw,14px)] leading-relaxed",
            )}
          >
            On a storm coast in 1974, a keeper hears tomorrow&apos;s forecast
            tonight, and starts saving the people it warns about.
          </p>
          {!narrow ? (
            <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
              {["Mystery", "3 episodes", "4 min each"].map((t) => (
                <span
                  key={t}
                  className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted"
                >
                  {t}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : i === 1 ? (
        <div className="flex h-full flex-col">
          <p className="text-[11.5px] font-semibold text-subtle">Cast</p>
          <ul className={cn("mt-2 gap-2", narrow ? "flex" : "grid")}>
            {CAST.map((c, j) => (
              <li
                key={c.name}
                className={cn(
                  "flex min-w-0 items-center gap-2.5",
                  narrow && "flex-1",
                )}
              >
                <Media
                  m={media[(j + 2) % Math.max(1, media.length)]}
                  className={cn(
                    "flex-none rounded-[4px]",
                    narrow ? "size-8" : "size-[clamp(30px,3.4vw,46px)]",
                  )}
                />
                <span className="min-w-0">
                  <span className="block truncate text-[clamp(11px,1vw,13.5px)] font-semibold">
                    {c.name}
                  </span>
                  {!narrow ? (
                    <span className="block truncate text-[clamp(10.5px,0.9vw,12.5px)] text-muted">
                      {c.role}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex h-full flex-col">
          <p className="text-[11.5px] font-semibold text-subtle">World</p>
          <dl
            className={cn(
              "mt-2 grid gap-x-3 text-[clamp(11px,1vw,13.5px)]",
              narrow
                ? "grid-cols-[auto_1fr] gap-y-0.5"
                : "grid-cols-[auto_1fr] gap-y-1.5",
            )}
          >
            {[
              ["Setting", "A storm coast, 1974"],
              ["Tone", "Quiet, eerie, warm"],
              ["Look", "Cinematic live action"],
              ["Music", "Low strings, radio static"],
            ]
              .slice(0, narrow ? 2 : 4)
              .map(([k2, v]) => (
                <React.Fragment key={k2}>
                  <dt className="text-subtle">{k2}</dt>
                  <dd className="truncate">{v}</dd>
                </React.Fragment>
              ))}
          </dl>
        </div>
      )}
    </div>
  );
}

function Waveform({ bars = 64 }: { bars?: number }) {
  const hs = React.useMemo(
    () =>
      Array.from(
        { length: bars },
        (_, i) =>
          0.25 + 0.75 * Math.abs(Math.sin(i * 0.61) * Math.cos(i * 0.23)),
      ),
    [bars],
  );
  return (
    <div className="flex h-full items-center gap-px px-1.5">
      {hs.map((h, i) => (
        <span
          key={i}
          className="w-full rounded-[1px] bg-current"
          style={{ height: `${Math.round(h * 80)}%` }}
        />
      ))}
    </div>
  );
}

function StageCanvas({
  media,
  d,
  className,
}: {
  media: ShowcaseMedia[];
  d: Discrete;
  className?: string;
}) {
  const [ref, { w: W, h: H }] = useSize<HTMLDivElement>();
  const g = W > 0 && H > 0 ? geometry(W, H) : null;
  const frameMedia = (i: number) =>
    media.length ? media[i % media.length] : undefined;
  const video = media.find((m) => m.kind === "video");
  const airOn = d.step >= 5;

  return (
    <div
      ref={ref}
      aria-hidden
      className={cn(
        "relative overflow-hidden rounded-[10px] border border-border bg-[#050504]",
        className,
      )}
    >
      {g ? (
        <>
          {/* Prompt */}
          <div
            className="absolute will-change-transform"
            style={{
              left: W / 2,
              top: H * 0.44,
              width: Math.min(W - 2 * g.pad, 640),
              opacity: `calc(1 - var(--tl))`,
              transform: `translate3d(-50%, calc(-50% + var(--pOut) * ${-(H * 0.44 - g.pad - (g.narrow ? 44 : 52))}px), 0) scale(calc(1 - var(--pOut) * 0.16))`,
              transformOrigin: "50% 0%",
            }}
          >
            <div className="rounded-[10px] border border-border-strong bg-surface/80 p-3 md:p-4">
              <p className="min-h-[2lh] text-[clamp(13px,1.35vw,18px)] leading-snug text-fg">
                {PROMPT.slice(0, d.chars)}
                {d.chars < PROMPT.length || d.step === 0 ? (
                  <span className="mk-caret" />
                ) : null}
              </p>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-[11px] text-subtle">Short series</span>
                <span className="rounded-md bg-accent px-2.5 py-1 text-[11.5px] font-semibold text-accent-fg">
                  Make my movie
                </span>
              </div>
            </div>
          </div>

          {/* Story bible */}
          {g.cards.map((r, i) => (
            <BibleCard key={i} i={i} rect={r} narrow={g.narrow} media={media} />
          ))}

          {/* Monitor (timeline preview, then the on-air player) */}
          <div
            className="absolute overflow-hidden rounded-[6px] bg-black will-change-transform"
            style={{
              left: g.monitor.x,
              top: g.monitor.y,
              width: g.monitor.w,
              height: g.monitor.h,
              opacity: `var(--tl)`,
              transformOrigin: "0 0",
              transform: `translate3d(calc(var(--air) * ${g.full.x - g.monitor.x}px), calc(var(--air) * ${g.full.y - g.monitor.y}px), 0) scale(calc(1 + var(--air) * ${g.full.w / g.monitor.w - 1}))`,
            }}
          >
            {airOn && video ? (
              <video
                src={video.url}
                poster={video.poster ?? undefined}
                autoPlay
                muted
                loop
                playsInline
                className="h-full w-full object-cover"
              />
            ) : (
              <Media m={frameMedia(d.play)} className="h-full w-full" />
            )}
            <span
              className="t-data absolute bottom-1.5 right-2 rounded-[3px] bg-black/70 px-1.5 text-[11px] text-fg"
              style={{ opacity: `calc(1 - var(--air))` }}
            >
              00:0{Math.floor(d.play / 2)}:
              {String((d.play * 31) % 60).padStart(2, "0")}
            </span>
          </div>

          {/* Timeline tracks */}
          <div
            className="absolute inset-0"
            style={{ opacity: `calc(var(--tl) * (1 - var(--air)))` }}
          >
            {(["Picture", "Dialogue", "Music", "Captions"] as const).map(
              (label, r) => {
                const y =
                  r === 0
                    ? g.trackTop
                    : g.trackTop +
                      g.picH +
                      g.rowGap +
                      (r - 1) * (g.smallH + g.rowGap);
                const h = r === 0 ? g.picH : g.smallH;
                return (
                  <React.Fragment key={label}>
                    <span
                      className="absolute flex items-center text-[clamp(10px,0.9vw,12px)] font-medium text-subtle"
                      style={{ left: g.pad, top: y, height: h }}
                    >
                      {label}
                    </span>
                    <span
                      className="absolute rounded-[3px] bg-white/[0.035]"
                      style={{ left: g.x0, top: y, width: g.spanW, height: h }}
                    />
                    {r === 1
                      ? [
                          [0.04, 0.2, "INES"],
                          [0.27, 0.16, "VOICE"],
                          [0.47, 0.22, "TOMAS"],
                          [0.76, 0.18, "INES"],
                        ].map(([s, wd, n]) => (
                          <span
                            key={`${s}`}
                            className="absolute flex items-center overflow-hidden rounded-[3px] border border-grade/40 bg-grade/15 px-1.5 text-[clamp(8.5px,0.75vw,10.5px)] font-semibold text-grade"
                            style={{
                              left: g.x0 + g.spanW * Number(s),
                              top: y,
                              width: g.spanW * Number(wd),
                              height: h,
                            }}
                          >
                            {n}
                          </span>
                        ))
                      : null}
                    {r === 2 ? (
                      <span
                        className="absolute overflow-hidden rounded-[3px] border border-success/30 bg-success/10 text-success/70"
                        style={{
                          left: g.x0,
                          top: y,
                          width: g.spanW,
                          height: h,
                        }}
                      >
                        <Waveform bars={g.narrow ? 36 : 80} />
                      </span>
                    ) : null}
                    {r === 3
                      ? [0.04, 0.27, 0.47, 0.76].map((s, j) => (
                          <span
                            key={s}
                            className="absolute rounded-[3px] border border-border-strong bg-white/[0.06]"
                            style={{
                              left: g.x0 + g.spanW * s,
                              top: y,
                              width: g.spanW * [0.19, 0.15, 0.21, 0.17][j],
                              height: h,
                            }}
                          />
                        ))
                      : null}
                  </React.Fragment>
                );
              },
            )}
            <span
              className="absolute w-px bg-accent"
              style={{
                left: g.x0,
                top: g.trackTop - 6,
                height: g.tracksH + 6,
                transform: `translate3d(calc(var(--ph) * ${g.spanW}px), 0, 0)`,
                boxShadow: "0 0 0 0.5px rgb(255 176 84 / 0.4)",
              }}
            />
          </div>

          {/* Shots: deal into the board, develop, then slide onto the picture track */}
          {g.grid.map((pos, i) => {
            const dev = d.dev[i] ?? 0;
            const state: PrintState =
              dev <= 0 ? "queued" : dev < 1 ? "developing" : "printed";
            const dx0 = W / 2 - g.fw / 2 - pos.x;
            const dy0 = H * 0.52 - g.fh / 2 - pos.y;
            const rot = (i % 2 ? -1 : 1) * (3 + (i % 4) * 2);
            const tx = g.clips[i].x - pos.x;
            const ty = g.clips[i].y - pos.y;
            const ts = g.picH / g.fh;
            const k = `clamp(0, calc(var(--dIn) * 2.1 - ${i * 0.15}), 1)`;
            return (
              <div
                key={i}
                className="absolute will-change-transform"
                style={{
                  left: pos.x,
                  top: pos.y,
                  width: g.fw,
                  height: g.fh,
                  ["--k" as string]: k,
                  opacity: `calc(var(--k) * (1 - var(--air)))`,
                  transformOrigin: "0 0",
                  transform: `translate3d(calc((1 - var(--k)) * ${dx0}px + var(--m) * ${tx}px), calc((1 - var(--k)) * ${dy0}px + var(--m) * ${ty}px), 0) rotate(calc((1 - var(--k)) * ${rot}deg)) scale(calc((0.72 + 0.28 * var(--k)) * (1 + var(--m) * ${ts - 1})))`,
                }}
              >
                <PrintFrame
                  state={state}
                  progress={dev}
                  imageSrc={frameMedia(i)?.poster}
                  aspect="16 / 9"
                  className="!top-0 h-full rounded-[4px]"
                  label={
                    <span
                      className="flex items-center gap-1.5"
                      style={{ opacity: `calc(1 - var(--m))` }}
                    >
                      {state === "queued"
                        ? `Shot ${i + 1}`
                        : state === "developing"
                          ? `${Math.round(dev * 100)}%`
                          : null}
                    </span>
                  }
                />
                {state === "printed" ? (
                  <span
                    className="absolute left-1.5 top-1.5 rounded-[3px] bg-black/70 px-1.5 py-px text-[clamp(8.5px,0.75vw,10.5px)] font-medium text-fg"
                    style={{ opacity: `calc(1 - var(--m))` }}
                  >
                    {frameMedia(i)?.modelName ?? `Shot ${i + 1}`}
                  </span>
                ) : null}
              </div>
            );
          })}

          {/* On air */}
          <div
            className="pointer-events-none absolute"
            style={{
              left: g.full.x,
              top: g.full.y,
              width: g.full.w,
              height: g.full.h,
              opacity: `clamp(0, calc(var(--air) * 2 - 1), 1)`,
            }}
          >
            <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/75 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/80 to-transparent" />
            <div className="absolute left-[3.5%] top-[5%] flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-[4px] bg-danger px-2 py-0.5 text-[clamp(10px,0.95vw,12.5px)] font-bold text-white">
                <span className="size-1.5 rounded-full bg-white" /> On air
              </span>
              <span className="text-[clamp(11px,1.1vw,15px)] font-semibold text-fg">
                Episode 1
              </span>
              <span className="hidden text-[clamp(11px,1.1vw,15px)] text-muted sm:inline">
                The Weather Station
              </span>
            </div>
            <div className="absolute inset-x-[3.5%] bottom-[6%]">
              <div className="h-[3px] overflow-hidden rounded-full bg-white/20">
                <div
                  className="h-full origin-left bg-fg"
                  style={{ transform: `scaleX(calc(0.12 + var(--ep) * 0.5))` }}
                />
              </div>
            </div>
          </div>

          {/* Next episodes: over the player on wide screens, under it on phones */}
          <div
            className="pointer-events-none absolute"
            style={
              g.narrow
                ? {
                    left: g.pad,
                    top: g.full.y + g.full.h + 12,
                    width: W - 2 * g.pad,
                    opacity: `clamp(0, calc(var(--air) * 2 - 1), 1)`,
                  }
                : {
                    right: g.full.x + g.full.w * 0.035,
                    top: g.full.y + g.full.h * 0.05,
                    width: Math.min(g.full.w * 0.42, 260),
                    opacity: `clamp(0, calc(var(--air) * 2 - 1), 1)`,
                  }
            }
          >
            <div className="rounded-[8px] border border-border bg-black/70 p-[clamp(10px,1.2vw,14px)] backdrop-blur-md">
              <p className="text-[clamp(10px,0.9vw,12px)] font-semibold text-subtle">
                Coming up
              </p>
              {[2, 3].map((n) => {
                const v = Math.max(
                  0,
                  Math.min(1, n === 2 ? d.ep * 1.6 : d.ep * 1.6 - 0.6),
                );
                return (
                  <div key={n} className="mt-2">
                    <div className="flex items-baseline justify-between gap-2 text-[clamp(10.5px,1vw,13px)]">
                      <span className="font-semibold text-fg">Episode {n}</span>
                      <span
                        className={cn(
                          "t-data",
                          v >= 1 ? "text-success" : "text-muted",
                        )}
                      >
                        {v >= 1
                          ? "Ready"
                          : v > 0
                            ? `${Math.round(v * 100)}%`
                            : "Writing"}
                      </span>
                    </div>
                    <div className="mt-1 h-[3px] overflow-hidden rounded-full bg-white/15">
                      <div
                        className="h-full origin-left bg-accent transition-transform duration-150"
                        style={{ transform: `scaleX(${v})` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------------------------- section */

function StepList({ step, className }: { step: number; className?: string }) {
  return (
    <ol className={cn("grid gap-1", className)}>
      {STEPS.map((s, i) => (
        <li
          key={s.title}
          className={cn(
            "relative border-l py-3 pl-5 transition-colors duration-300",
            i === step ? "border-fg" : "border-border",
          )}
          aria-current={i === step ? "step" : undefined}
        >
          <p
            className={cn(
              "text-[17px] font-semibold leading-snug transition-colors duration-300",
              i === step ? "text-fg" : "text-subtle",
            )}
          >
            {s.title}
          </p>
          <div
            className={cn(
              "grid transition-[grid-template-rows,opacity] duration-500 ease-[var(--ease-enter)]",
              i === step
                ? "grid-rows-[1fr] opacity-100"
                : "grid-rows-[0fr] opacity-0",
            )}
          >
            <p className="overflow-hidden text-[14.5px] leading-relaxed text-muted">
              <span className="block pt-1.5">{s.body}</span>
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

const STATIC_STEPS: Array<{ v: Partial<Vars>; d: Partial<Discrete> }> = [
  { v: { type: 1 }, d: { chars: PROMPT.length } },
  { v: { type: 1, pOut: 1, bIn: 1 }, d: { chars: PROMPT.length, step: 1 } },
  {
    v: { type: 1, pOut: 1, bIn: 1, bOut: 1, dIn: 1 },
    d: { chars: PROMPT.length, step: 2 },
  },
  {
    v: { type: 1, pOut: 1, bIn: 1, bOut: 1, dIn: 1 },
    d: { chars: PROMPT.length, step: 3, dev: [1, 1, 1, 1, 1, 0.6, 0, 0] },
  },
  {
    v: { type: 1, pOut: 1, bIn: 1, bOut: 1, dIn: 1, tl: 1, m: 1, ph: 0.45 },
    d: { chars: PROMPT.length, step: 4, dev: Array(8).fill(1), play: 3 },
  },
  {
    v: {
      type: 1,
      pOut: 1,
      bIn: 1,
      bOut: 1,
      dIn: 1,
      tl: 1,
      m: 1,
      ph: 1,
      air: 1,
      ep: 0.7,
    },
    d: {
      chars: PROMPT.length,
      step: 5,
      dev: Array(8).fill(1),
      play: 7,
      ep: 0.7,
    },
  },
];

function StaticStory({ media }: { media: ShowcaseMedia[] }) {
  const zero = varsAt(0);
  const d0 = discreteAt(0);
  return (
    <div className="mx-auto grid max-w-[1440px] gap-14 px-4 md:px-8">
      {STATIC_STEPS.map((s, i) => (
        <div
          key={i}
          className="grid items-center gap-6 md:grid-cols-[minmax(0,360px)_1fr] md:gap-12"
        >
          <div>
            <p className="t-data text-[13px] text-subtle">Step {i + 1}</p>
            <h3 className="mt-1 text-[22px] font-semibold">{STEPS[i].title}</h3>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">
              {STEPS[i].body}
            </p>
          </div>
          <div style={cssVars({ ...zero, ...s.v })}>
            <StageCanvas
              media={media}
              d={{ ...d0, ...s.d }}
              className="aspect-[16/10] w-full"
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function PinnedStory({ media }: { media: ShowcaseMedia[] }) {
  const section = React.useRef<HTMLElement>(null);
  const stage = React.useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: section,
    offset: ["start start", "end end"],
  });
  const [d, setD] = React.useState<Discrete>(() => discreteAt(0));
  const last = React.useRef("");

  const apply = React.useCallback((p: number) => {
    const el = stage.current;
    if (el) {
      const v = varsAt(p);
      for (const [k, n] of Object.entries(v))
        el.style.setProperty(`--${k}`, n.toFixed(4));
      el.style.setProperty("--prog", p.toFixed(4));
    }
    const next = discreteAt(p);
    const key = JSON.stringify(next);
    if (key !== last.current) {
      last.current = key;
      setD(next);
    }
  }, []);

  useMotionValueEvent(scrollYProgress, "change", apply);
  React.useEffect(() => apply(scrollYProgress.get()), [apply, scrollYProgress]);

  return (
    <section
      ref={section}
      className="relative h-[520vh]"
      aria-label="How a film gets made"
    >
      <div
        ref={stage}
        className="sticky top-0 flex h-[100svh] flex-col overflow-hidden"
        style={cssVars(varsAt(0))}
      >
        <div className="mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col gap-4 px-4 pb-5 pt-20 md:grid md:grid-cols-[minmax(0,360px)_1fr] md:items-center md:gap-12 md:px-8 md:pb-10 md:pt-24">
          <div className="flex-none">
            <h2 className="t-scope text-[clamp(30px,3.6vw,52px)]">
              One line in. A series that keeps going.
            </h2>
            {/* Mobile: only the active step */}
            <div
              className="relative mt-3 h-[72px] md:hidden"
              aria-live="polite"
            >
              <p className="text-[15.5px] font-semibold">
                {STEPS[d.step].title}
              </p>
              <p className="mt-1 line-clamp-2 text-[13.5px] leading-snug text-muted">
                {STEPS[d.step].body}
              </p>
            </div>
            <StepList step={d.step} className="mt-8 hidden md:grid" />
            <div className="mt-6 hidden h-px w-full overflow-hidden bg-border md:block">
              <div
                className="h-full origin-left bg-fg"
                style={{ transform: "scaleX(var(--prog, 0))" }}
              />
            </div>
          </div>
          <StageCanvas
            media={media}
            d={d}
            className="min-h-0 w-full flex-1 md:aspect-[16/10] md:max-h-[calc(100svh-180px)] md:flex-none"
          />
        </div>
      </div>
    </section>
  );
}

export default function Story({ media }: { media: ShowcaseMedia[] }) {
  const reduced = useReducedMotion();
  return (
    <div id="how" className="scroll-mt-0">
      {reduced ? (
        <section aria-label="How a film gets made" className="py-24">
          <div className="mx-auto mb-14 max-w-[1440px] px-4 md:px-8">
            <h2 className="t-scope max-w-[18ch] text-[clamp(34px,4.4vw,64px)]">
              One line in. A series that keeps going.
            </h2>
          </div>
          <StaticStory media={media} />
        </section>
      ) : (
        <PinnedStory media={media} />
      )}
    </div>
  );
}
