"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowUp } from "lucide-react";
import { Button } from "@/components/ui";
import { PrintFrame } from "@/components/media/print-frame";
import type { GenerationDTO } from "@/lib/api/types";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";
import { InViewVideo, Masonry, ratioOf, stillOf, useReducedMotion, visualOutput } from "./media";

const EXAMPLES = [
  "A lighthouse keeper finds a radio that only plays tomorrow's weather.",
  "Two rival chefs share a food truck for one summer in Lisbon.",
  "A night-shift nurse keeps meeting the same patient on different floors.",
];

/** Where the prompt goes: the Director's new production page, through sign-up when needed. */
export function directorHref(prompt: string, signedIn: boolean): string {
  const target = prompt.trim() ? `/app/director/new?prompt=${encodeURIComponent(prompt.trim())}` : "/app/director/new";
  return signedIn ? target : `/signup?next=${encodeURIComponent(target)}`;
}

export function PromptField({ signedIn, id = "hero-prompt", className }: { signedIn: boolean; id?: string; className?: string }) {
  const router = useRouter();
  const [value, setValue] = React.useState("");
  const [placeholder] = React.useState(() => EXAMPLES[0]);
  return (
    <form
      className={cn("w-full", className)}
      onSubmit={(e) => {
        e.preventDefault();
        router.push(directorHref(value, signedIn));
      }}
    >
      <label htmlFor={id} className="mb-2 block text-[13px] font-medium text-fg">
        Your film in one line
      </label>
      <div className="rounded-2xl border border-border-strong bg-surface/95 p-2 backdrop-blur-md focus-within:border-grade">
        <textarea
          id={id}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          rows={2}
          maxLength={600}
          placeholder={placeholder}
          className="block w-full resize-none bg-transparent px-2 py-1.5 text-[15px] leading-relaxed text-fg outline-none placeholder:text-subtle"
        />
        <div className="flex items-center justify-between gap-3 pl-2">
          <p className="text-xs text-subtle">Free to plan. Nothing is generated until you approve the budget.</p>
          <Button type="submit" variant="primary" size="md" className="flex-none">
            Start a film <ArrowUp className="hidden sm:block" aria-hidden />
          </Button>
        </div>
      </div>
    </form>
  );
}

function WallTile({ g, play }: { g: GenerationDTO; play: boolean }) {
  const out = visualOutput(g);
  if (!out) return null;
  const still = stillOf(out);
  return (
    <div className="relative overflow-hidden rounded-[6px] bg-surface" style={{ aspectRatio: String(ratioOf(g)) }}>
      {out.kind === "video" ? (
        <InViewVideo src={out.url} poster={still} play={play} />
      ) : still ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={still} alt="" className="block h-full w-full object-cover" loading="lazy" draggable={false} />
      ) : null}
    </div>
  );
}

/** A wall of real public generations behind the headline. */
function MediaWall({ items }: { items: GenerationDTO[] }) {
  // Repeat a short feed so the wall always reaches the fold.
  const filled = React.useMemo(() => {
    const out: Array<GenerationDTO & { _k: string }> = [];
    for (let r = 0; out.length < 24 && r < 6; r++) items.forEach((g) => out.push({ ...g, _k: `${g.id}-${r}` }));
    return out;
  }, [items]);
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <Masonry
        items={filled}
        getKey={(g) => g._k}
        ratio={ratioOf}
        minColumn={220}
        maxColumns={6}
        className="-mt-10 px-1 opacity-[0.62]"
        render={(g, i) => <WallTile g={g} play={i < 18} />}
      />
      <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgb(0_0_0/0.55)_0%,rgb(0_0_0/0.15)_30%,rgb(0_0_0/0.7)_62%,#000_92%)]" />
    </div>
  );
}

/** Product fallback when the showcase is empty: the composer and a results grid, live but not interactive. */
function ProductPreview() {
  const reduced = useReducedMotion();
  const [p, setP] = React.useState(0.42);
  React.useEffect(() => {
    if (reduced) return;
    const t = window.setInterval(() => setP((v) => (v >= 0.96 ? 0.08 : v + 0.02)), 700);
    return () => window.clearInterval(t);
  }, [reduced]);
  return (
    <div aria-hidden className="grid overflow-hidden rounded-2xl border border-border bg-background md:grid-cols-[300px_1fr]">
      <div className="hidden border-r border-border bg-surface p-4 md:block">
        <p className="text-[15px] font-semibold">Video</p>
        <div className="mt-4 inline-flex h-8 items-center gap-2 rounded-full border border-border-strong px-3 text-[13px]">
          <span className="size-2 rounded-full bg-fg" /> Kling 3.0
        </div>
        <p className="mt-4 text-[12.5px] font-medium">What happens in the shot</p>
        <div className="mt-2 rounded-md border border-input-border p-3 text-[13px] leading-relaxed text-muted">
          A ferry pilot steers through thick fog. Rain beads on the wheelhouse glass; one lamp lights her face.
        </div>
        <div className="mt-4 grid grid-cols-4 gap-1 text-center text-xs">
          {["3 s", "5 s", "8 s", "10 s"].map((d) => (
            <span key={d} className={cn("rounded-md border py-1.5 t-data", d === "5 s" ? "border-grade text-grade" : "border-border text-muted")}>
              {d}
            </span>
          ))}
        </div>
        <div className="mt-5 flex h-10 items-center justify-between rounded-md bg-accent px-3 text-sm font-semibold text-accent-fg">
          Generate 4 videos <span className="t-data">48 credits</span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-1 p-1">
        <PrintFrame state="developing" progress={p} label={`${Math.round(p * 100)}%`} />
        <PrintFrame state="queued" label="Queued" />
        <PrintFrame state="queued" label="Queued, 2nd in line" />
        <PrintFrame state="ng" />
      </div>
    </div>
  );
}

export function Hero({ items, signedIn }: { items: GenerationDTO[]; signedIn: boolean }) {
  const hasWall = items.length >= 4;
  return (
    <section className={cn("relative isolate overflow-hidden", hasWall ? "min-h-[min(100dvh,980px)]" : "")} aria-labelledby="hero-title">
      <style>{`
        @keyframes cp-desqueeze { from { font-stretch: 62%; opacity: 0; letter-spacing: 0.02em } to { font-stretch: 125%; opacity: 1; letter-spacing: -0.035em } }
        .cp-desqueeze { animation: cp-desqueeze 1100ms var(--ease-enter, cubic-bezier(.16,1,.3,1)) 120ms both }
        @media (prefers-reduced-motion: reduce) { .cp-desqueeze { animation: none } }
      `}</style>
      {hasWall ? <MediaWall items={items} /> : null}
      <div
        className={cn(
          "relative mx-auto flex max-w-[1440px] flex-col px-4 md:px-8",
          hasWall ? "min-h-[min(100dvh,980px)] justify-end pb-14 pt-32 md:pb-20" : "pb-16 pt-32 md:pt-40",
        )}
      >
        <div className="grid items-end gap-10 lg:grid-cols-[1fr_440px]">
          <div>
            <h1 id="hero-title" className="t-scope cp-desqueeze max-w-[14ch] text-[clamp(46px,8.4vw,112px)]">
              {BRAND.tagline}.
            </h1>
            <p className="mt-6 max-w-[52ch] text-[16px] leading-relaxed text-muted md:text-[17px]">
              Give the Director one line. It writes the script, casts the characters, generates and checks every shot, edits the episode, and keeps the story going on your own channel. Every image, video and audio model is in the same studio when you want to do it by hand.
            </p>
          </div>
          <PromptField signedIn={signedIn} />
        </div>
        {hasWall ? null : (
          <div className="mt-14">
            <ProductPreview />
          </div>
        )}
      </div>
    </section>
  );
}
