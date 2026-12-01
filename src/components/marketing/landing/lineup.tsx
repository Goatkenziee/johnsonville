"use client";
import * as React from "react";
import Link from "next/link";
import { motion, useScroll, useTransform } from "motion/react";
import { AudioLines, Film, Image as ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { InViewVideo, useReducedMotion } from "../media";
import { useMediaQuery } from "../hooks";
import type { LineupModel } from "../types";

/*
 * Model lineup: on wide screens the section pins and the strip of model cards slides sideways
 * while the page scrolls down. On phones (and with reduced motion) it is a native swipe strip.
 */

/** Audio models have no picture: show their sound as a level meter instead of an empty frame. */
function AudioFrame({ seed }: { seed: number }) {
  return (
    <div className="flex h-full items-center gap-[3px] px-6 text-fg/55" aria-hidden>
      {Array.from({ length: 56 }, (_, i) => {
        const h = 0.12 + 0.8 * Math.abs(Math.sin((i + seed) * 0.37) * Math.cos((i + seed) * 0.11));
        return <span key={i} className="w-full rounded-[1px] bg-current" style={{ height: `${Math.round(h * 100)}%` }} />;
      })}
    </div>
  );
}

function ModelCard({ m }: { m: LineupModel }) {
  const Icon = m.modality === "audio" ? AudioLines : m.modality === "image" ? ImageIcon : Film;
  return (
    <article className="group relative flex w-[min(82vw,380px)] flex-none snap-start flex-col overflow-hidden rounded-[10px] border border-border bg-surface md:w-[400px]">
      <div className="relative aspect-[16/10] overflow-hidden bg-[#0b0a09]">
        {m.media ? (
          m.media.kind === "video" ? (
            <InViewVideo src={m.media.url} poster={m.media.poster} className="transition-transform duration-700 group-hover:scale-[1.03]" />
          ) : m.media.poster ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={m.media.poster} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]" />
          ) : null
        ) : (
          m.modality === "audio" ? (
            <AudioFrame seed={m.id.length} />
          ) : (
            <div className="grid h-full place-items-center">
              <span className="flex flex-col items-center gap-2 text-[12.5px] text-subtle">
                <Icon className="size-5" strokeWidth={1.5} aria-hidden />
                No public example yet
              </span>
            </div>
          )
        )}
        {m.badge ? <span className="absolute left-3 top-3 rounded-[4px] bg-black/75 px-2 py-0.5 text-[11.5px] font-semibold">{m.badge}</span> : null}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <p className="text-[12.5px] text-subtle">{m.vendor}</p>
        <h3 className="t-title mt-1 text-[26px]">{m.name}</h3>
        <p className="mt-2 line-clamp-3 text-[14px] leading-relaxed text-muted">{m.bestAt}.</p>
        <dl className="mt-auto grid grid-cols-3 gap-3 border-t border-border pt-4 text-[12px]">
          <div>
            <dt className="text-subtle">{m.maxLength ? "Max length" : "Output"}</dt>
            <dd className="t-data mt-0.5 text-[14px] text-fg">{m.maxLength ?? (m.modality === "image" ? "Image" : m.modality === "audio" ? "Speech" : "Video")}</dd>
          </div>
          <div>
            <dt className="text-subtle">Native audio</dt>
            <dd className="mt-0.5 text-[14px] text-fg">{m.modality === "audio" ? "Audio" : m.nativeAudio ? "Yes" : "No"}</dd>
          </div>
          <div>
            <dt className="text-subtle">Price</dt>
            <dd className="mt-0.5 text-[13px] leading-snug text-fg">{m.price}</dd>
          </div>
        </dl>
      </div>
    </article>
  );
}

function Heading({ total }: { total: number }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-6">
      <div>
        <h2 id="models-title" className="t-scope max-w-[16ch] text-[clamp(36px,4.8vw,72px)]">
          Every model worth using.
        </h2>
        <p className="mt-5 max-w-[52ch] text-[16px] leading-relaxed text-muted">
          {total} image, video and audio models on one balance. Pick one yourself, or let the Director choose the right one for each shot.
        </p>
      </div>
      <Link href="/app/video" className="rounded-md border border-border-strong px-4 py-2 text-[14px] font-medium transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Browse all models
      </Link>
    </div>
  );
}

function Pinned({ models, total }: { models: LineupModel[]; total: number }) {
  const section = React.useRef<HTMLElement>(null);
  const track = React.useRef<HTMLDivElement>(null);
  const [dist, setDist] = React.useState(0);
  React.useEffect(() => {
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setDist(Math.max(0, el.scrollWidth - window.innerWidth + 64)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { scrollYProgress } = useScroll({ target: section, offset: ["start start", "end end"] });
  const x = useTransform(scrollYProgress, [0.05, 0.95], [0, -dist]);
  const bar = useTransform(scrollYProgress, [0.05, 0.95], [0, 1]);
  return (
    <section ref={section} id="models" aria-labelledby="models-title" className="relative scroll-mt-0 border-t border-border" style={{ height: `calc(100svh + ${dist}px)` }}>
      <div className="sticky top-0 flex h-[100svh] flex-col justify-center overflow-hidden">
        <div className="mx-auto w-full max-w-[1440px] px-8">
          <Heading total={total} />
        </div>
        <motion.div ref={track} style={{ x }} className="mt-12 flex gap-4 pl-8 will-change-transform xl:pl-[max(2rem,calc((100vw-1440px)/2+2rem))]">
          {models.map((m) => (
            <ModelCard key={m.id} m={m} />
          ))}
          <div className="w-8 flex-none" />
        </motion.div>
        <div className="mx-auto mt-10 w-full max-w-[1440px] px-8">
          <div className="h-px w-full overflow-hidden bg-border">
            <motion.div className="h-full origin-left bg-fg" style={{ scaleX: bar }} />
          </div>
        </div>
      </div>
    </section>
  );
}

function Strip({ models, total }: { models: LineupModel[]; total: number }) {
  return (
    <section id="models" aria-labelledby="models-title" className="scroll-mt-16 border-t border-border py-24">
      <div className="mx-auto max-w-[1440px] px-4 md:px-8">
        <Heading total={total} />
      </div>
      <div className={cn("mk-noscrollbar mt-10 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 md:px-8")} data-lenis-prevent-horizontal tabIndex={0} aria-label="Models">
        {models.map((m) => (
          <ModelCard key={m.id} m={m} />
        ))}
      </div>
    </section>
  );
}

export default function Lineup({ models, total }: { models: LineupModel[]; total: number }) {
  const reduced = useReducedMotion();
  const wide = useMediaQuery("(min-width: 1024px) and (min-height: 700px)", true);
  return wide && !reduced ? <Pinned models={models} total={total} /> : <Strip models={models} total={total} />;
}
