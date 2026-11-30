"use client";
import * as React from "react";

/** Tiny external store for the playhead so only the parts that show it re-render per frame. */
export class Clock {
  private t = 0;
  private subs = new Set<() => void>();
  get = () => this.t;
  set(ms: number) {
    const v = Math.max(0, ms);
    if (v === this.t) return;
    this.t = v;
    this.subs.forEach((f) => f());
  }
  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => {
      this.subs.delete(f);
    };
  };
}

export function useClock(c: Clock): number {
  return React.useSyncExternalStore(c.subscribe, c.get, () => 0);
}
