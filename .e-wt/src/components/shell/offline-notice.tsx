"use client";
import Link from "next/link";
import { FlaskConical } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui";
import { useMe } from "@/hooks/use-me";

/** Shown when models run on the built-in renderer instead of real providers. */
export function OfflineNotice({ compact }: { compact?: boolean }) {
  const { data: me } = useMe();
  if (!me) return null;
  const noProviders = !me.providers.some((p) => p.configured);
  if (me.mockMode !== "always" && !noProviders) return null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-[30px] items-center gap-1.5 rounded-md border border-warning/40 px-2.5 text-[12.5px] font-semibold text-warning hover:bg-warning/10"
          aria-label="Offline preview mode. Learn more"
        >
          <FlaskConical className="size-3.5" />
          {compact ? null : <span>Offline preview mode</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(92vw,340px)] p-4">
        <p className="text-sm font-semibold">Offline preview mode</p>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
          {me.mockMode === "always"
            ? "This studio is set to preview mode, so every model runs on the built-in renderer."
            : "No model provider is connected yet, so every model runs on the built-in renderer."}{" "}
          You get real images, video and audio to try every tool, and they cost no credits. They won&rsquo;t look like the real models.
        </p>
        <Link
          href="/app/settings?tab=providers"
          className="mt-3 inline-flex h-8 items-center rounded-md border border-input-border px-3 text-[13px] font-semibold hover:bg-surface-2"
        >
          Connect a provider in Settings
        </Link>
      </PopoverContent>
    </Popover>
  );
}
