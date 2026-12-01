import "server-only";
import { EventEmitter } from "node:events";
import { pgClient } from "@/server/db";

/**
 * Realtime events for the UI (delivered over SSE by /api/events). Events are small
 * "something changed" notifications; clients refetch details through the REST API.
 * Cross-process fan-out uses Postgres LISTEN/NOTIFY when running on Postgres; with PGlite
 * (single process) the in-memory emitter is enough.
 */
export type AppEventType =
  | "generation.updated"
  | "asset.created"
  | "production.updated"
  | "production.message"
  | "episode.updated"
  | "shot.updated"
  | "render.updated"
  | "timeline.updated"
  | "format.updated"
  | "credits.updated"
  | "notification";

export interface AppEvent {
  type: AppEventType;
  userId: string;
  /** Primary object id (generation id, production id, ...). */
  id?: string;
  /** Small payload (status, progress, ids). Keep under ~4KB. */
  data?: Record<string, unknown>;
  at?: number;
}

const CHANNEL = "everreel_events";
const ORIGIN = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

type BusState = { emitter: EventEmitter; listening?: Promise<void> };
const g = globalThis as unknown as { __everreelBus?: BusState };

function bus(): BusState {
  if (!g.__everreelBus) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(10_000);
    g.__everreelBus = { emitter };
  }
  return g.__everreelBus;
}

function ensureListening(): void {
  const b = bus();
  if (b.listening) return;
  const pg = pgClient();
  if (!pg) {
    b.listening = Promise.resolve();
    return;
  }
  b.listening = pg
    .listen(CHANNEL, (payload) => {
      try {
        const msg = JSON.parse(payload) as { origin: string; event: AppEvent };
        if (msg.origin !== ORIGIN) b.emitter.emit("event", msg.event);
      } catch {
        /* ignore malformed */
      }
    })
    .then(() => undefined)
    .catch((err) => {
      console.error("[events] LISTEN failed", err);
      b.listening = undefined;
    });
}

export function publish(event: AppEvent): void {
  const e = { ...event, at: event.at ?? Date.now() };
  bus().emitter.emit("event", e);
  const pg = pgClient();
  if (pg) {
    const payload = JSON.stringify({ origin: ORIGIN, event: e });
    if (payload.length < 7900) {
      pg.notify(CHANNEL, payload).catch((err) => console.error("[events] NOTIFY failed", err));
    }
  }
}

/** Subscribe to every event for a user. Returns an unsubscribe function. */
export function subscribe(userId: string, onEvent: (e: AppEvent) => void): () => void {
  ensureListening();
  const handler = (e: AppEvent) => {
    if (e.userId === userId) onEvent(e);
  };
  bus().emitter.on("event", handler);
  return () => bus().emitter.off("event", handler);
}

/** Subscribe to all events (admin dashboards, public stream pages filter themselves). */
export function subscribeAll(onEvent: (e: AppEvent) => void): () => void {
  ensureListening();
  bus().emitter.on("event", onEvent);
  return () => bus().emitter.off("event", onEvent);
}
