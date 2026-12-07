"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowDown } from "lucide-react";
import { Button } from "@/components/ui";
import { PrintFrame } from "@/components/media/print-frame";
import { cn } from "@/lib/utils";
import { InViewVideo, useReducedMotion } from "./media";
import type { ShowcaseMedia } from "./types";

export const EXAMPLE_PROMPTS = [
  "A lighthouse keeper finds a radio that only plays tomorrow's weather.",
  "Two rival chefs share one food truck for a summer in Lisbon.",
  "A night-shift nurse keeps meeting the same patient on different floors.",
  "A retired astronaut opens a diner at the edge of the desert.",
];

/** Where the prompt goes: the Director's new production page, through sign-up when needed. */
export function directorHref(prompt: string, signedIn: boolean): string {
  const target = prompt.trim() ? `/app/director/new?prompt=${encodeURIComponent(prompt.trim())}` : "/app/director/new";
  return signedIn ? target : `/signup?next=${encodeURIComponent(target)}`;
}

/** Types example prompts one after another until `active` turns false. */
function useTypewriter(lines: string[], active: boolean): { text: string; index: number } {
  const [state, setState] = React.useState({ index: 0, chars: 0, phase: "type" as "type" | "hold" | "erase" });
  React.useEffect(() => {
    if (!active) return;
    const line = lines[state.index] ?? "";
    let delay = 0;
    let next = state;
    if (state.phase === "type") {
      if (state.chars < line.length) {
        delay = state.chars === 0 ? 500 : 26 + Math.random() * 36;
        next = { ...state, chars: state.chars + 1 };
      } else {
        delay = 0;
        next = { ...state, phase: "hold" };
      }
    } else if (state.phase === "hold") {
      delay = 2600;
      next = { ...state, phase: "erase" };
    } else if (state.chars > 0) {
      delay = 11;
      next = { ...state, chars: Math.max(0, state.chars - 3) };
    } else {
      delay = 0;
      next = { index: (state.index + 1) % lines.length, chars: 0, phase: "type" };
    }
    const t = window.setTimeout(() => setState(next), delay);
    return () => window.clearTimeout(t);
  }, [state, active, lines]);
  return { text: (lines[state.index] ?? "").slice(0, state.chars), index: state.index };
}

/**
 * The one-line prompt. Types sample prompts by itself until the visitor focuses it; submitting an
 * empty field uses the sample on screen. Enter submits, Shift+Enter adds a line, "/" focuses it.
 */
export function PromptField({
  signedIn,
  id = "hero-prompt",
  className,
  size = "lg",
  autoType = true,
  shortcut = false,
}: {
  signedIn: boolean;
  id?: string;
  className?: string;
  size?: "lg" | "md";
  autoType?: boolean;
  shortcut?: boolean;
}) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = React.useState("");
  const [focused, setFocused] = React.useState(false);
  const [touched, setTouched] = React.useState(false);
  const typing = autoType && !reduced && !touched && !value;
  const { text, index } = useTypewriter(EXAMPLE_PROMPTS, typing);
  const sample = EXAMPLE_PROMPTS[index] ?? EXAMPLE_PROMPTS[0];

  React.useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      ref.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut]);

  const lg = size === "lg";
  return (
    <form
      className={cn("w-full text-left", className)}
      onSubmit={(e) => {
        e.preventDefault();
        router.push(directorHref(value.trim() || sample, signedIn));
      }}
    >
      <label htmlFor={id} className="sr-only">
        Describe your movie in one line
      </label>
      <div
        className={cn(
          "group relative rounded-[10px] border bg-black/60 backdrop-blur-xl transition-colors duration-200",
          focused ? "border-grade" : "border-border-strong hover:border-[rgb(243_238_230/0.3)]",
        )}
      >
        <div className="relative">
          <textarea
            ref={ref}
            id={id}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onFocus={() => {
              setFocused(true);
              setTouched(true);
            }}
            onBlur={() => setFocused(false)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            rows={2}
            maxLength={600}
            placeholder={typing ? "" : sample}
            className={cn(
              "block w-full resize-none bg-transparent text-fg outline-none placeholder:text-subtle",
              lg ? "min-h-[84px] px-5 pt-4 text-[17px] leading-[1.55] md:text-[19px]" : "min-h-[64px] px-4 pt-3.5 text-[16px] leading-[1.55]",
            )}
          />
          {typing ? (
            <div aria-hidden className={cn("pointer-events-none absolute inset-0 text-fg/90", lg ? "px-5 pt-4 text-[17px] leading-[1.55] md:text-[19px]" : "px-4 pt-3.5 text-[16px] leading-[1.55]")}>
              {text}
              <span className="mk-caret" />
            </div>
          ) : null}
        </div>
        <div className={cn("flex items-center justify-between gap-3", lg ? "px-3 pb-3 pl-5" : "px-2.5 pb-2.5 pl-4")}>
          <p className="hidden text-[12.5px] text-subtle sm:block">
            Free to plan. Nothing is generated until you approve the budget.
            {shortcut ? (
              <span className="ml-2 hidden lg:inline">
                Press <kbd className="rounded-[4px] border border-border-strong px-1.5 py-px text-[11px] text-muted">/</kbd> to type
              </span>
            ) : null}
          </p>
          <Button type="submit" variant="primary" size={lg ? "lg" : "md"} className="ml-auto flex-none font-semibold">
            Make my movie
          </Button>
        </div>
      </div>
    </form>
  );
}

/* --------------------------------------------------------------------------- media wall */

const COLS = [
  { drift: -140, dur: 110, reverse: false },
  { drift: -320, dur: 140, reverse: true },
  { drift: -60, dur: 95, reverse: false },
  { drift: -260, dur: 130, reverse: true },
  { drift: -180, dur: 120, reverse: false },
];

function WallTile({ m, eager }: { m: ShowcaseMedia; eager: boolean }) {
  return (
    <div className="relative overflow-hidden rounded-[6px] bg-surface" style={{ aspectRatio: String(Math.max(0.56, Math.min(1.8, m.ratio))) }}>
      {m.kind === "video" ? (
        <InViewVideo src={m.url} poster={m.poster} />
      ) : m.poster ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={m.poster} alt="" className="block h-full w-full object-cover" loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} />
      ) : null}
    </div>
  );
}

/** Product fallback tiles when nothing is public yet: the real generation states, no art. */
function FallbackTile({ i }: { i: number }) {
  const states = ["developing", "queued", "developing", "printed", "queued", "developing"] as const;
  const s = states[i % states.length];
  const p = ((i * 37) % 80) / 100 + 0.12;
  return (
    <PrintFrame
      state={s === "printed" ? "developing" : s}
      progress={p}
      aspect={i % 3 === 0 ? "9 / 16" : i % 3 === 1 ? "16 / 9" : "1 / 1"}
      className="rounded-[6px]"
      label={s === "queued" ? "Queued" : `Generating ${Math.round(p * 100)}%`}
    />
  );
}

function MediaWall({ media }: { media: ShowcaseMedia[] }) {
  // Deal items round-robin into columns, then repeat each column so the idle drift loops seamlessly.
  const columns = React.useMemo(() => {
    const per = 6;
    return COLS.map((_, c) => {
      const list: Array<{ key: string; m: ShowcaseMedia | null; i: number }> = [];
      for (let k = 0; k < per; k++) {
        const idx = c + k * COLS.length;
        const m = media.length ? media[(idx + c * 2) % media.length] : null;
        list.push({ key: `${c}-${k}`, m, i: idx });
      }
      return list;
    });
  }, [media]);

  return (
    <div aria-hidden className="mk-wall pointer-events-none absolute inset-0 overflow-hidden opacity-[0.45] md:opacity-[0.62]">
      <div className="mk-wall-inner absolute -inset-x-[6%] -top-[12%] flex h-[150%] gap-1 px-1">
        {columns.map((col, c) => (
          <div
            key={c}
            className={cn("mk-col min-w-0 flex-1", c === 3 && "hidden md:block", c === 4 && "hidden lg:block", c === 2 && "hidden sm:block")}
            style={{ ["--drift" as string]: `${COLS[c].drift}px`, marginTop: `${(c % 2) * -9 - 3}%` }}
          >
            <div className={cn("mk-float flex flex-col gap-1")} style={{ ["--dur" as string]: `${COLS[c].dur}s`, animationDirection: COLS[c].reverse ? "reverse" : undefined }}>
              {[0, 1].map((rep) =>
                col.map(({ key, m, i }) => (
                  <React.Fragment key={`${key}-${rep}`}>{m ? <WallTile m={m} eager={rep === 0 && i < 10} /> : <FallbackTile i={i} />}</React.Fragment>
                )),
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------------- hero */

export function Hero({ media, signedIn }: { media: ShowcaseMedia[]; signedIn: boolean }) {
  return (
    <section aria-labelledby="hero-title" className="relative isolate flex min-h-[100svh] flex-col overflow-hidden">
      <MediaWall media={media} />
      {/* Legibility: a dark vignette over the wall (functional, not decoration). On phones the
          copy spans the full width, so the vignette does too. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_120%_62%_at_50%_50%,rgb(0_0_0/0.92)_0%,rgb(0_0_0/0.8)_55%,rgb(0_0_0/0.45)_100%)] md:bg-[radial-gradient(ellipse_62%_58%_at_50%_50%,rgb(0_0_0/0.9)_0%,rgb(0_0_0/0.72)_50%,rgb(0_0_0/0.35)_100%)]" />
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-black/90 to-transparent" />
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black to-transparent" />

      <div className="mk-hero-out relative z-10 mx-auto flex w-full max-w-[1320px] flex-1 flex-col items-center justify-center px-4 pb-24 pt-28 text-center md:px-8">
        <h1 id="hero-title" className="t-scope text-[clamp(44px,7.2vw,112px)]">
          <span className="mk-line" style={{ ["--i" as string]: 0 }}>
            <span>The film studio</span>
          </span>
          <span className="mk-line" style={{ ["--i" as string]: 1 }}>
            <span>that never wraps.</span>
          </span>
        </h1>
        <p className="mk-enter mt-7 max-w-[54ch] text-[16px] leading-relaxed text-muted md:text-[18px]" style={{ ["--i" as string]: 0 }}>
          Give the Director one line. It writes the story, casts the characters, shoots every scene with the right model, cuts the episode, and keeps the series going.
        </p>
        <div className="mk-enter mt-9 w-full max-w-[760px]" style={{ ["--i" as string]: 1 }}>
          <PromptField signedIn={signedIn} shortcut />
        </div>
      </div>

      <a
        href="#how"
        className="mk-enter absolute bottom-6 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-2 rounded-full px-3 py-1.5 text-[12.5px] text-subtle transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ ["--i" as string]: 3 }}
      >
        See how it works <ArrowDown className="size-3.5" aria-hidden />
      </a>
    </section>
  );
}
