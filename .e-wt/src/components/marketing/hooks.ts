"use client";
import * as React from "react";

/** A media query as a live boolean; `server` is the value used for SSR and hydration. */
export function useMediaQuery(query: string, server = false): boolean {
  return React.useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => server,
  );
}

/** True once the element has come within `margin` of the viewport (never flips back). */
export function useSeen<T extends Element>(margin = "0px 0px -15% 0px"): [React.RefObject<T | null>, boolean] {
  const ref = React.useRef<T>(null);
  const [seen, setSeen] = React.useState(false);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: margin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [margin, seen]);
  return [ref, seen];
}

/** Counts from 0 to `to` over `ms` once `run` turns true (instant with reduced motion). */
export function useCountUp(to: number, run: boolean, ms = 1400): number {
  const [v, setV] = React.useState(0);
  React.useEffect(() => {
    if (!run) return;
    const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = instant ? 1 : Math.min(1, (t - t0) / ms);
      setV(Math.round(to * (1 - Math.pow(1 - k, 4))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, run, ms]);
  return v;
}

const noop = () => () => {};
/** False during SSR and hydration, true afterwards. */
export function useHydrated(): boolean {
  return React.useSyncExternalStore(noop, () => true, () => false);
}
