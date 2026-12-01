"use client";
import * as React from "react";
import { cn } from "@/lib/utils";

/** prefers-reduced-motion as a live boolean (false on the server). */
export function useReducedMotion(): boolean {
  return React.useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}

export { visualOutput, stillOf, ratioOf } from "./media-utils";

/** Muted looping video that plays only while on screen (and never with reduced motion). */
export function InViewVideo({ src, poster, className, play = true }: { src: string; poster?: string | null; className?: string; play?: boolean }) {
  const ref = React.useRef<HTMLVideoElement>(null);
  const reduced = useReducedMotion();
  React.useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (reduced || !play) {
      v.pause();
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) void v.play().catch(() => {});
        else v.pause();
      },
      { threshold: 0.15 },
    );
    io.observe(v);
    return () => io.disconnect();
  }, [reduced, play]);
  return (
    <video
      ref={ref}
      src={src}
      poster={poster ?? undefined}
      muted
      loop
      playsInline
      preload="metadata"
      aria-hidden
      className={cn("block h-full w-full object-cover", className)}
    />
  );
}

/** Container width via ResizeObserver. */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = React.useRef<T>(null);
  const [w, setW] = React.useState(0);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/**
 * Masonry that keeps earlier items in place when more load (greedy shortest-column fill).
 * `minColumn` is the narrowest column width in px.
 */
export function Masonry<T>({
  items,
  ratio,
  render,
  getKey,
  minColumn = 260,
  maxColumns = 5,
  gap = 4,
  className,
}: {
  items: T[];
  ratio: (item: T) => number;
  render: (item: T, index: number) => React.ReactNode;
  getKey: (item: T) => string;
  minColumn?: number;
  maxColumns?: number;
  gap?: number;
  className?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const cols = Math.max(2, Math.min(maxColumns, Math.floor((width + gap) / (minColumn + gap)) || 2));
  const columns = React.useMemo(() => {
    const out: Array<Array<{ item: T; index: number }>> = Array.from({ length: cols }, () => []);
    const heights = new Array<number>(cols).fill(0);
    items.forEach((item, index) => {
      let c = 0;
      for (let i = 1; i < cols; i++) if (heights[i] < heights[c] - 0.01) c = i;
      out[c].push({ item, index });
      heights[c] += 1 / Math.max(0.3, Math.min(3, ratio(item)));
    });
    return out;
  }, [items, cols, ratio]);

  return (
    <div ref={ref} className={cn("flex items-start", className)} style={{ gap }}>
      {columns.map((col, i) => (
        <div key={i} className="flex min-w-0 flex-1 flex-col" style={{ gap }}>
          {col.map(({ item, index }) => (
            <React.Fragment key={getKey(item)}>{render(item, index)}</React.Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}
