"use client";
import * as React from "react";
import { ChannelPlayer } from "./channel-player";
import { useWatch } from "./watch-page";
import { BRAND } from "@/lib/brand";

/** Chromeless channel player for iframes. Autoplays muted; the viewer unmutes. */
export function EmbedPage({ id }: { id: string }) {
  const q = useWatch(id);
  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => setOrigin(window.location.origin), []);
  const data = q.data;
  const published = data?.episodes.filter((e) => e.status === "published") ?? [];
  const latest = published[published.length - 1] ?? null;

  return (
    <div className="relative flex h-dvh w-full flex-col bg-black text-fg">
      <div className="relative min-h-0 flex-1">
        {q.isPending ? (
          <div className="grid size-full place-items-center text-sm text-muted">Loading the channel</div>
        ) : !data ? (
          <div className="grid size-full place-items-center px-6 text-center text-sm text-muted">This channel is not available.</div>
        ) : (
          <ChannelPlayer
            playlistUrl={data.stream.playlistUrl}
            live={data.stream.live}
            fallbackSrc={latest?.render?.url ?? null}
            poster={latest?.poster?.url ?? data.production.cover?.posterUrl ?? null}
            aspect="auto"
            className="!aspect-auto h-full"
            label={data.production.title}
            empty="The first episode is being made."
            autoPlay
          />
        )}
      </div>
      <a href={`${origin}/`} target="_blank" rel="noopener noreferrer" className="absolute bottom-10 right-2 z-20 rounded-[4px] bg-black/60 px-2 py-0.5 text-[11px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Made with {BRAND.name}
      </a>
    </div>
  );
}
