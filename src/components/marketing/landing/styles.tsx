"use client";
import * as React from "react";
import Link from "next/link";
import { Clapperboard } from "lucide-react";
import { cn } from "@/lib/utils";
import { InViewVideo } from "../media";
import type { StyleCard } from "../types";

/* Styles: rendered previews when they exist (play while on screen), a quiet frame otherwise. */

function facts(s: StyleCard): string[] {
  return [s.mode === "stills" ? "Narrated stills" : "Full motion", s.captions ? "Captions" : null, s.vertical ? "9:16" : null].filter(Boolean) as string[];
}

function Card({ s, i }: { s: StyleCard; i: number }) {
  return (
    <li className={cn("mk-reveal group relative overflow-hidden rounded-[6px] bg-surface", s.vertical ? "row-span-2" : "")} style={{ ["--i" as string]: i % 6 }}>
      <div className={cn("relative h-full w-full", s.vertical ? "min-h-[360px]" : "aspect-[4/3]")}>
        {s.previewUrl && s.previewKind === "video" ? (
          <InViewVideo src={s.previewUrl} className="transition-transform duration-700 group-hover:scale-[1.03]" />
        ) : s.previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={s.previewUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]" />
        ) : null}
        <div className={cn("absolute inset-0", s.previewUrl ? "bg-gradient-to-t from-black/85 via-black/10 to-transparent" : "")} />
        <div className="absolute inset-x-0 bottom-0 p-4">
          <h3 className="text-[16px] font-semibold leading-snug">{s.name}</h3>
          <p className={cn("mt-1 text-[13px] leading-snug text-muted", s.previewUrl ? "line-clamp-1 opacity-0 transition-opacity duration-300 group-hover:opacity-100" : "line-clamp-3")}>{s.description}</p>
          <p className="mt-2 flex flex-wrap gap-1.5">
            {facts(s).map((f) => (
              <span key={f} className="rounded-full border border-border-strong bg-black/30 px-2 py-0.5 text-[11px] text-muted">
                {f}
              </span>
            ))}
          </p>
        </div>
      </div>
    </li>
  );
}

export default function Styles({ styles }: { styles: StyleCard[] }) {
  const withPreview = styles.filter((s) => s.previewUrl).length;
  return (
    <section id="styles" aria-labelledby="styles-title" className="scroll-mt-16 border-t border-border">
      <div className="mx-auto max-w-[1440px] px-4 py-24 md:px-8 md:py-36">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h2 id="styles-title" className="mk-reveal t-scope max-w-[15ch] text-[clamp(36px,4.8vw,72px)]">
              Pick a look. It holds for the whole series.
            </h2>
            <p className="mk-reveal mt-5 max-w-[54ch] text-[16px] leading-relaxed text-muted" style={{ ["--i" as string]: 1 }}>
              {styles.length} styles set how every frame is prompted, how it is cut, and whether it is narrated. Every episode keeps the same look.
              {withPreview === 0 ? " Previews appear here once they are rendered." : ""}
            </p>
          </div>
        </div>
        <ul className="mt-12 grid auto-rows-auto grid-cols-2 gap-1 md:grid-cols-3 lg:grid-cols-4">
          {styles.map((s, i) => (
            <Card key={s.id} s={s} i={i} />
          ))}
          <li className="mk-reveal">
            <Link
              href="/app/formats"
              className="group flex h-full min-h-[200px] flex-col justify-between rounded-[6px] border border-border-strong p-5 transition-colors hover:border-fg/40 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Clapperboard className="size-5 text-muted" strokeWidth={1.5} aria-hidden />
              <span>
                <span className="block text-[17px] font-semibold">Make videos like this</span>
                <span className="mt-1 block text-[13.5px] leading-snug text-muted">Start from a proven format and swap in your own story.</span>
                <span className="mt-3 inline-flex items-center gap-1.5 text-[13.5px] font-medium text-fg">
                  Browse formats
                </span>
              </span>
            </Link>
          </li>
        </ul>
      </div>
    </section>
  );
}
