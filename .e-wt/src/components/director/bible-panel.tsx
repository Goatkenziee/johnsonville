"use client";
import * as React from "react";
import { MapPin, UserRound } from "lucide-react";
import type { ProductionStateDTO } from "@/lib/api/types";
import { PrintFrame } from "@/components/media/print-frame";
import { cn } from "@/lib/utils";

type Tab = "story" | "cast" | "places" | "memory";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "story", label: "Story" },
  { id: "cast", label: "Cast" },
  { id: "places", label: "Places" },
  { id: "memory", label: "Memory" },
];

function H({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-1.5 text-[12.5px] font-semibold text-fg">{children}</h3>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-[13px] leading-relaxed text-subtle">{children}</p>;
}

function sheetImage(a: { thumbnailUrl: string | null; posterUrl: string | null; url: string } | null) {
  return a ? (a.thumbnailUrl ?? a.posterUrl ?? a.url) : null;
}

export function BiblePanel({ state }: { state: ProductionStateDTO }) {
  const [tab, setTab] = React.useState<Tab>("story");
  const { bible, cast, locations, memory, production } = state;

  return (
    <div className="flex min-h-0 flex-col">
      <div role="tablist" aria-label="Story bible" className="flex gap-0.5 px-3 pb-3 pt-3">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            id={`bible-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="bible-panel"
            onClick={() => setTab(t.id)}
            className={cn(
              "h-7 rounded-[4px] px-2.5 text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tab === t.id ? "bg-surface-2 text-fg" : "text-subtle hover:text-fg",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="bible-panel" role="tabpanel" aria-labelledby={`bible-tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        {tab === "story" ? (
          bible ? (
            <div className="space-y-5">
              <section>
                <H>Logline</H>
                <p className="text-[14px] leading-relaxed text-fg">{bible.logline}</p>
              </section>
              <section>
                <H>Genre and tone</H>
                <p className="text-[13px] leading-relaxed text-muted">
                  {bible.genre}. {bible.tone}
                </p>
                {bible.themes.length ? (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {bible.themes.map((t) => (
                      <span key={t} className="rounded-[4px] bg-surface-2 px-1.5 py-0.5 text-[11.5px] text-muted">
                        {t}
                      </span>
                    ))}
                  </div>
                ) : null}
              </section>
              <section>
                <H>Visual style</H>
                <p className="text-[13px] leading-relaxed text-muted">{bible.visualStyle.summary}</p>
                {bible.visualStyle.palette.length ? <p className="mt-1.5 text-xs text-subtle">Palette: {bible.visualStyle.palette.join(", ")}</p> : null}
                <p className="mt-1 text-xs text-subtle">Light: {bible.visualStyle.lighting}</p>
                <p className="mt-1 text-xs text-subtle">Camera: {bible.visualStyle.camera}</p>
              </section>
              {bible.continuityRules.length ? (
                <section>
                  <H>Rules of the world</H>
                  <ul className="space-y-1.5">
                    {bible.continuityRules.map((r, i) => (
                      <li key={i} className="relative pl-3.5 text-[13px] leading-snug text-muted before:absolute before:left-0 before:top-[7px] before:size-1 before:rounded-full before:bg-subtle">
                        {r}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              <section>
                <H>Series</H>
                <p className="text-[13px] leading-relaxed text-muted">{bible.seriesArc.premise}</p>
              </section>
            </div>
          ) : (
            <Empty>
              {production.status === "planning" ? "The Director is writing the story bible. It appears here as soon as it is ready." : "No story bible yet."}
            </Empty>
          )
        ) : null}

        {tab === "cast" ? (
          cast.length ? (
            <ul className="divide-y divide-border">
              {cast.map((c) => {
                const img = sheetImage(c.sheet);
                return (
                  <li key={c.key} className="flex gap-3 py-3 first:pt-0">
                    <div className="w-[72px] flex-none">
                      {img ? (
                        <PrintFrame state="printed" imageSrc={img} aspect="3 / 4" grain={false} alt={`${c.name} character sheet`} />
                      ) : (
                        <div className="grid aspect-[3/4] place-items-center rounded-[6px] border border-border bg-surface text-subtle">
                          <UserRound className="size-4" aria-hidden />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 text-[13px]">
                      <p className="font-semibold text-fg">
                        {c.name} <span className="font-normal text-subtle">{c.role}</span>
                      </p>
                      <p className="mt-0.5 line-clamp-4 text-xs leading-relaxed text-muted">{c.appearance}</p>
                      <p className="mt-1 text-[11.5px] text-subtle">
                        {c.sheet ? "Sheet ready" : "Sheet pending"}
                        {c.characterId ? ", saved character" : ""}
                        {c.voiceId ? ", voice set" : ""}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty>Cast appears here once the bible is written.</Empty>
          )
        ) : null}

        {tab === "places" ? (
          locations.length ? (
            <ul className="space-y-4">
              {locations.map((l) => {
                const img = sheetImage(l.plate);
                return (
                  <li key={l.key}>
                    {img ? (
                      <PrintFrame state="printed" imageSrc={img} aspect="16 / 9" grain={false} alt={`${l.name} establishing plate`} />
                    ) : (
                      <div className="grid aspect-video place-items-center rounded-[6px] border border-border bg-surface text-subtle">
                        <MapPin className="size-4" aria-hidden />
                      </div>
                    )}
                    <p className="mt-1.5 text-[13px] font-semibold">{l.name}</p>
                    <p className="line-clamp-3 text-xs leading-relaxed text-muted">{l.description}</p>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty>Places appear here once the bible is written.</Empty>
          )
        ) : null}

        {tab === "memory" ? (
          <div className="space-y-5">
            <section>
              <H>Story so far</H>
              {memory.episodes.length ? (
                <ol className="space-y-3">
                  {memory.episodes.map((e) => (
                    <li key={e.index} className="text-[13px]">
                      <p className="font-medium text-fg">
                        Episode {e.index + 1}: {e.title}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted">{e.summary}</p>
                    </li>
                  ))}
                </ol>
              ) : (
                <Empty>Nothing has aired yet. Summaries are saved here after each episode.</Empty>
              )}
            </section>
            <section>
              <H>Open threads</H>
              {memory.openThreads.length ? (
                <ul className="space-y-1.5">
                  {memory.openThreads.map((t, i) => (
                    <li key={i} className="relative pl-3.5 text-[13px] leading-snug text-muted before:absolute before:left-0 before:top-[7px] before:size-1 before:rounded-full before:bg-grade">
                      {t}
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>No open threads.</Empty>
              )}
            </section>
            {memory.facts.length ? (
              <section>
                <H>Facts the Director remembers</H>
                <ul className="space-y-1.5">
                  {memory.facts.slice(-12).map((t, i) => (
                    <li key={i} className="text-xs leading-snug text-subtle">
                      {t}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
