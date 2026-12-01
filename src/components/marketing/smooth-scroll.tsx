"use client";
import * as React from "react";
import Lenis from "lenis";
import { cancelFrame, frame } from "motion/react";
import { useReducedMotion } from "./media";

/**
 * Marketing-only motion runtime:
 *  - Lenis smooth scrolling, driven from motion's frame loop so `useScroll` values and Lenis
 *    land on the same frame (off with reduced motion);
 *  - one shared IntersectionObserver that adds `.is-in` to every `.mk-reveal` element.
 */
export function SmoothScroll() {
  const reduced = useReducedMotion();

  React.useEffect(() => {
    if (reduced) return;
    const lenis = new Lenis({ autoRaf: false, anchors: { offset: -64 }, lerp: 0.11, stopInertiaOnNavigate: true });
    const update = (data: { timestamp: number }) => lenis.raf(data.timestamp);
    frame.update(update, true);
    return () => {
      cancelFrame(update);
      lenis.destroy();
    };
  }, [reduced]);

  React.useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -12% 0px", threshold: 0.01 },
    );
    const seen = new WeakSet<Element>();
    const scan = () => {
      document.querySelectorAll(".mk-reveal:not(.is-in)").forEach((el) => {
        if (seen.has(el)) return;
        seen.add(el);
        io.observe(el);
      });
    };
    scan();
    const mo = new MutationObserver(() => scan());
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, []);

  return null;
}
