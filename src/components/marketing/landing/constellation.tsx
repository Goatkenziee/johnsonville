"use client";
import * as React from "react";
import Link from "next/link";
import {
  motion,
  useScroll,
  useTransform,
  type MotionValue,
} from "motion/react";
import { BrandMark } from "@/components/shell/brand";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "../media";
import { useHydrated } from "../hooks";

/* "Connected to everything": the studio in the middle, lines drawing out to what it connects to. */

const NODES = [
  { mono: "Cl", name: "Claude", role: "Writes and directs" },
  { mono: "fa", name: "fal.ai", role: "Hosted model routes" },
  { mono: "Hf", name: "Higgsfield", role: "Cinema Studio, Soul" },
  { mono: "EL", name: "ElevenLabs", role: "Voices, music, sound" },
  { mono: "Go", name: "Google", role: "Veo, Nano Banana" },
  { mono: "OA", name: "OpenAI", role: "GPT Image" },
  { mono: "Rw", name: "Runway", role: "Gen-4.5, Aleph" },
  { mono: "Lu", name: "Luma", role: "Ray, Photon" },
  { mono: "Kl", name: "Kling", role: "Video and lip sync" },
  { mono: "MM", name: "MiniMax", role: "Video, speech, music" },
  { mono: "Rp", name: "Replicate", role: "Open models" },
  { mono: "CU", name: "ComfyUI", role: "Your own GPUs" },
  { mono: "MC", name: "Your MCP servers", role: "Any tool as a step" },
  { mono: "Cl", name: "Claude via MCP", role: "Run the studio from chat" },
];

function pos(i: number, n: number) {
  const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
  return {
    x: Math.round((50 + Math.cos(a) * 41) * 100) / 100,
    y: Math.round((50 + Math.sin(a) * 40) * 100) / 100,
  };
}

function Line({
  i,
  n,
  progress,
}: {
  i: number;
  n: number;
  progress: MotionValue<number>;
}) {
  const p = pos(i, n);
  const X = p.x * 10;
  const Y = p.y * 6;
  const mx = (500 + X) / 2;
  const my = (300 + Y) / 2;
  const dx = X - 500;
  const dy = Y - 300;
  const len = Math.hypot(dx, dy) || 1;
  const cx = mx + (-dy / len) * 40;
  const cy = my + (dx / len) * 40;
  const start = (i / n) * 0.45;
  const pathLength = useTransform(progress, [start, start + 0.35], [0, 1]);
  return (
    <motion.path
      d={`M500,300 Q${cx.toFixed(1)},${cy.toFixed(1)} ${X.toFixed(1)},${Y.toFixed(1)}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={1}
      vectorEffect="non-scaling-stroke"
      style={{ pathLength }}
    />
  );
}

function Node({
  i,
  n,
  progress,
}: {
  i: number;
  n: number;
  progress: MotionValue<number>;
}) {
  const p = pos(i, n);
  const start = (i / n) * 0.45 + 0.3;
  const opacity = useTransform(
    progress,
    [start - 0.1, start + 0.05],
    [0.25, 1],
  );
  const node = NODES[i];
  const right = p.x >= 50;
  return (
    <motion.li
      className={cn("absolute flex w-[190px] -translate-y-1/2 items-center gap-2.5", right ? "-translate-x-5" : "-translate-x-[170px] flex-row-reverse text-right")}
      style={{ left: `${p.x}%`, top: `${p.y}%`, opacity }}
    >
      <Mono mono={node.mono} />
      <span className="min-w-0">
        <span className="block truncate text-[13.5px] font-semibold">{node.name}</span>
        <span className="block truncate text-[12px] text-muted">{node.role}</span>
      </span>
    </motion.li>
  );
}

function Mono({ mono }: { mono: string }) {
  return (
    <span
      aria-hidden
      className="grid size-10 flex-none place-items-center rounded-[8px] border border-border-strong bg-surface text-[14px] font-bold tracking-[-0.02em] text-fg"
      style={{ fontStretch: "112%" }}
    >
      {mono}
    </span>
  );
}

function Hub() {
  return (
    <div className="flex items-center gap-3 rounded-[10px] border border-fg/25 bg-surface px-5 py-4">
      <BrandMark className="h-[18px] w-[24px]" />
      <span>
        <span
          className="block text-[16px] font-bold"
          style={{ fontStretch: "112%" }}
        >
          {BRAND.name}
        </span>
        <span className="block text-[12px] text-muted">
          Studio, Director, API
        </span>
      </span>
    </div>
  );
}

export default function Constellation({ signedIn }: { signedIn: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start 0.9", "center 0.5"],
  });
  const still = useTransform(scrollYProgress, () => 1);
  const progress = reduced ? still : scrollYProgress;
  const hydrated = useHydrated();
  const integrations = signedIn
    ? "/app/integrations"
    : `/signup?next=${encodeURIComponent("/app/integrations")}`;
  return (
    <section aria-labelledby="connect-title" className="border-t border-border">
      <div className="mx-auto max-w-[1440px] px-4 py-24 md:px-8 md:py-36">
        <div className="grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <h2
              id="connect-title"
              className="mk-reveal t-scope max-w-[14ch] text-[clamp(36px,4.8vw,72px)]"
            >
              Connected to everything.
            </h2>
            <p
              className="mk-reveal mt-5 max-w-[56ch] text-[16px] leading-relaxed text-muted"
              style={{ ["--i" as string]: 1 }}
            >
              Use our keys or bring your own. Add your MCP servers as tools the
              Director can call, embed your channel anywhere, or drive the whole
              studio from Claude.
            </p>
          </div>
          <div
            className="mk-reveal flex flex-wrap gap-2"
            style={{ ["--i" as string]: 2 }}
          >
            <Link
              href={integrations}
              className="rounded-md border border-border-strong px-4 py-2 text-[14px] font-medium transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Open integrations
            </Link>
            <Link
              href="/docs"
              className="rounded-md px-4 py-2 text-[14px] font-medium text-muted transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Read the docs
            </Link>
          </div>
        </div>

        {/* Wide: constellation (client only: its lines are scroll-driven) */}
        <div
          ref={ref}
          className={cn(
            "relative mt-14 hidden aspect-[1000/600] w-full",
            hydrated && "lg:block",
          )}
        >
          {hydrated ? (
            <>
              <svg
                viewBox="0 0 1000 600"
                preserveAspectRatio="none"
                className="absolute inset-0 h-full w-full text-fg/25"
                aria-hidden
              >
                {NODES.map((_, i) => (
                  <Line key={i} i={i} n={NODES.length} progress={progress} />
                ))}
              </svg>
              <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
                <Hub />
              </div>
              <ul aria-label="Connections">
                {NODES.map((_, i) => (
                  <Node key={i} i={i} n={NODES.length} progress={progress} />
                ))}
              </ul>
            </>
          ) : null}
        </div>

        {/* Narrow: list */}
        <div className={cn("mt-10", hydrated && "lg:hidden")}>
          <Hub />
          <ul
            className="mt-1 grid grid-cols-1 gap-1 border-l border-border pl-4 pt-3 sm:grid-cols-2"
            aria-label="Connections"
          >
            {NODES.map((node, i) => (
              <li
                key={node.name}
                className="mk-reveal flex items-center gap-3 py-1.5"
                style={{ ["--i" as string]: i % 4 }}
              >
                <Mono mono={node.mono} />
                <span>
                  <span className="block text-[14px] font-semibold">
                    {node.name}
                  </span>
                  <span className="block text-[12.5px] text-muted">
                    {node.role}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
