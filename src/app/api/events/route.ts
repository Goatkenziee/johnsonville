import { route } from "@/server/http";
import { subscribe } from "@/server/events/bus";

export const dynamic = "force-dynamic";

const PING_MS = 20_000;

/**
 * GET /api/events — Server-Sent Events stream of the signed-in user's AppEvents
 * (`data: {...}\n\n`), with a `: ping` comment every 20 s to keep proxies from closing it.
 */
export const GET = route(async (req, { principal }) => {
  const userId = principal.user.id;
  const encoder = new TextEncoder();
  let close: () => void = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsubscribe: () => void = () => {};
      let ping: ReturnType<typeof setInterval> | undefined;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          close();
        }
      };
      close = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        if (ping) clearInterval(ping);
        req.signal.removeEventListener("abort", close);
        try {
          controller.close();
        } catch {
          /* already closed by the runtime */
        }
      };
      unsubscribe = subscribe(userId, (event) => send(`data: ${JSON.stringify(event)}\n\n`));
      ping = setInterval(() => send(": ping\n\n"), PING_MS);
      if (req.signal.aborted) close();
      else req.signal.addEventListener("abort", close);
      send(`retry: 3000\n: connected\n\n`);
    },
    cancel() {
      close();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
});
