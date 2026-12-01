"use client";
import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "../media";
import type { ShowcaseMedia } from "../types";

/*
 * "Talk to it while it builds": a Director chat whose notes arrive as they scroll into view,
 * beside a sticky player that visibly changes with each note (music, grade, a rewritten scene,
 * a poster). The note closest to the middle of the screen is the one the player shows.
 */

const NOTES = [
  {
    you: "Make the music darker.",
    director: "Rescored episode 1: low strings in D minor, 68 bpm. The radio static stays under scene 2.",
    change: "music",
  },
  {
    you: "Grade it colder, like the storm never ends.",
    director: "Regraded every shot cooler and lower contrast. Skin tones are held.",
    change: "grade",
  },
  {
    you: "Add a twist in scene 3: the voice on the radio is Ines, years older.",
    director: "Rewrote scene 3 and reshot two shots. Ines now hears her own voice read the forecast.",
    change: "scene",
  },
  {
    you: "Use Nano Banana for a poster.",
    director: "Poster ready, made with Nano Banana Pro in 2:3. It is in your library.",
    change: "poster",
  },
] as const;

function MusicBars({ dark }: { dark: boolean }) {
  const bars = 48;
  return (
    <div className="flex h-10 items-end gap-[3px]" aria-hidden>
      {Array.from({ length: bars }, (_, i) => {
        const bright = 0.35 + 0.65 * Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.31));
        const low = 0.18 + 0.4 * Math.abs(Math.sin(i * 0.27));
        return (
          <span
            key={i}
            className={cn("w-full origin-bottom rounded-[1px] transition-[transform,background-color] duration-700 ease-[var(--ease-enter)]", dark ? "bg-grade/80" : "bg-success/80")}
            style={{ height: "100%", transform: `scaleY(${(dark ? low : bright).toFixed(3)})`, transitionDelay: `${i * 8}ms` }}
          />
        );
      })}
    </div>
  );
}

function Player({ active, media }: { active: number; media: ShowcaseMedia[] }) {
  const stills = media.filter((m) => m.poster);
  const shotA = stills[0];
  const shotB = stills[1] ?? stills[0];
  const poster = stills.find((m) => m.ratio < 1) ?? stills[2] ?? stills[0];
  const cold = active >= 1;
  const twist = active >= 2;
  const showPoster = active >= 3;
  return (
    <div className="overflow-hidden rounded-[10px] border border-border bg-surface" aria-hidden>
      <div className="relative aspect-video overflow-hidden bg-black">
        {[shotA, shotB].map((m, i) => (
          <div key={i} className={cn("absolute inset-0 transition-opacity duration-700", (i === 1) === twist ? "opacity-100" : "opacity-0")}>
            {m?.poster ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={m.poster}
                alt=""
                loading="lazy"
                className="h-full w-full object-cover transition-[filter] duration-1000"
                style={{ filter: cold ? "saturate(0.55) hue-rotate(-14deg) brightness(0.82) contrast(0.95)" : "none" }}
              />
            ) : (
              <div className="h-full w-full bg-surface-2" />
            )}
          </div>
        ))}
        <div className={cn("absolute inset-0 bg-[#3a66b0] mix-blend-color transition-opacity duration-1000", cold ? "opacity-25" : "opacity-0")} />
        <div className="absolute left-3 top-3 flex items-center gap-2">
          <span className="rounded-[4px] bg-black/70 px-2 py-0.5 text-[12px] font-semibold">{twist ? "Scene 3, rewritten" : "Scene 2"}</span>
          {cold ? <span className="rounded-[4px] bg-grade/90 px-2 py-0.5 text-[12px] font-semibold text-grade-fg">Cold grade</span> : null}
        </div>
        <div
          className={cn(
            "absolute bottom-3 right-3 w-[24%] overflow-hidden rounded-[4px] border border-white/20 shadow-[0_12px_32px_rgb(0_0_0/0.6)] transition-[transform,opacity] duration-700 ease-[var(--ease-enter)]",
            showPoster ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0",
          )}
          style={{ aspectRatio: "2 / 3" }}
        >
          {poster?.poster ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={poster.poster} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <div className="h-full w-full bg-surface-2" />
          )}
          <span className="absolute inset-x-0 bottom-0 bg-black/70 px-1.5 py-1 text-[10px] font-semibold">Poster</span>
        </div>
      </div>
      <div className="grid gap-3 p-4">
        <div className="flex items-center justify-between text-[12.5px]">
          <span className="font-semibold">Music</span>
          <span className="text-muted transition-colors">{active >= 0 ? "Low strings, D minor, 68 bpm" : "Warm folk guitar, 112 bpm"}</span>
        </div>
        <MusicBars dark={active >= 0} />
        <div className="grid grid-cols-4 gap-1">
          {["Scene 1", "Scene 2", "Scene 3", "Scene 4"].map((s, i) => (
            <span
              key={s}
              className={cn(
                "rounded-[4px] border px-2 py-1.5 text-[11.5px] transition-colors duration-500",
                i === 2 && twist ? "border-grade/60 bg-grade/10 text-grade" : "border-border text-muted",
              )}
            >
              {s}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function Note({ n, i, onActive }: { n: (typeof NOTES)[number]; i: number; onActive: (i: number) => void }) {
  const ref = React.useRef<HTMLLIElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) onActive(i);
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [i, onActive]);
  return (
    <li ref={ref} className="grid gap-3 py-6 md:py-10">
      <div className="mk-reveal ml-auto max-w-[88%] rounded-[10px] rounded-br-[3px] bg-surface-2 px-4 py-3">
        <p className="text-[11.5px] font-semibold text-subtle">You</p>
        <p className="t-script mt-1 text-[15px] leading-relaxed text-fg">{n.you}</p>
      </div>
      <div className="mk-reveal max-w-[92%] rounded-[10px] rounded-bl-[3px] border border-border px-4 py-3" style={{ ["--i" as string]: 3 }}>
        <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-subtle">
          Director <Check className="size-3.5 text-success" aria-label="done" />
        </p>
        <p className="t-script mt-1 text-[14.5px] leading-relaxed text-muted">{n.director}</p>
      </div>
    </li>
  );
}

export default function Conversation({ media }: { media: ShowcaseMedia[] }) {
  const reduced = useReducedMotion();
  const [active, setActive] = React.useState(-1);
  const onActive = React.useCallback((i: number) => setActive(i), []);
  return (
    <section aria-labelledby="talk-title" className="border-t border-border">
      <div className="mx-auto grid max-w-[1440px] gap-x-16 px-4 py-24 md:grid-cols-[1fr_1.15fr] md:px-8 md:py-36">
        <div>
          <h2 id="talk-title" className="mk-reveal t-scope max-w-[14ch] text-[clamp(36px,4.8vw,72px)]">
            Talk to it while it builds.
          </h2>
          <p className="mk-reveal mt-6 max-w-[46ch] text-[16px] leading-relaxed text-muted" style={{ ["--i" as string]: 1 }}>
            Notes go to the Director in plain words. It changes only what you asked for and keeps the rest of the cut.
          </p>
        </div>
        <div className="sticky top-16 z-10 -mx-4 mt-8 bg-background px-4 pb-3 pt-2 md:static md:col-start-2 md:row-span-2 md:row-start-1 md:m-0 md:bg-transparent md:p-0">
          <div className="md:sticky md:top-24">
            <Player active={reduced ? NOTES.length - 1 : active} media={media} />
            <p className="mt-3 hidden text-[12.5px] text-subtle md:block">The player follows the note you are reading.</p>
          </div>
        </div>
        <ol className="mt-2 md:mt-10">
          {NOTES.map((n, i) => (
            <Note key={n.you} n={n} i={i} onActive={onActive} />
          ))}
        </ol>
      </div>
    </section>
  );
}
