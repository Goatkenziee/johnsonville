"use client";
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

/** Shape of events pushed by /api/events (see src/server/events/bus.ts). */
export interface LiveEvent {
  type: string;
  userId: string;
  id?: string;
  data?: Record<string, unknown>;
  at?: number;
}

type Listener = (e: LiveEvent) => void;
const listeners = new Set<Listener>();
let source: EventSource | null = null;
let refs = 0;

function connect() {
  if (source || typeof window === "undefined") return;
  source = new EventSource("/api/events");
  source.onmessage = (msg) => {
    try {
      const e = JSON.parse(msg.data) as LiveEvent;
      for (const l of listeners) l(e);
    } catch {
      /* ignore */
    }
  };
  source.onerror = () => {
    // EventSource reconnects by itself; nothing to do.
  };
}

/** Subscribe to live events for the signed-in user (one shared EventSource per tab). */
export function useLiveEvent(listener: Listener) {
  useEffect(() => {
    listeners.add(listener);
    refs++;
    connect();
    return () => {
      listeners.delete(listener);
      refs--;
      if (refs === 0 && source) {
        source.close();
        source = null;
      }
    };
  }, [listener]);
}

/**
 * Mount once inside the app shell: maps server events to query invalidations so every
 * page stays live without polling.
 */
export function useLiveInvalidation() {
  const qc = useQueryClient();
  useEffect(() => {
    const onEvent: Listener = (e) => {
      switch (e.type) {
        case "generation.updated":
          if (e.id) qc.invalidateQueries({ queryKey: ["generation", e.id] });
          qc.invalidateQueries({ queryKey: ["generations"] });
          break;
        case "asset.created":
          qc.invalidateQueries({ queryKey: ["assets"] });
          break;
        case "production.updated":
        case "production.message":
        case "episode.updated":
        case "shot.updated": {
          const pid = (e.data?.productionId as string | undefined) ?? (e.type === "production.updated" ? e.id : undefined);
          if (pid) qc.invalidateQueries({ queryKey: ["production", pid] });
          qc.invalidateQueries({ queryKey: ["productions"] });
          break;
        }
        case "render.updated":
          if (e.id) qc.invalidateQueries({ queryKey: ["render", e.id] });
          qc.invalidateQueries({ queryKey: ["renders"] });
          break;
        case "timeline.updated":
          if (e.id) qc.invalidateQueries({ queryKey: ["timeline", e.id] });
          break;
        case "format.updated":
          if (e.id) qc.invalidateQueries({ queryKey: ["format", e.id] });
          qc.invalidateQueries({ queryKey: ["formats"] });
          break;
        case "credits.updated":
          qc.invalidateQueries({ queryKey: ["me"] });
          qc.invalidateQueries({ queryKey: ["credit-transactions"] });
          break;
        case "notification":
          qc.invalidateQueries({ queryKey: ["notifications"] });
          break;
      }
    };
    listeners.add(onEvent);
    refs++;
    connect();
    return () => {
      listeners.delete(onEvent);
      refs--;
      if (refs === 0 && source) {
        source.close();
        source = null;
      }
    };
  }, [qc]);
}
