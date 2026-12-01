"use client";
/**
 * AssetSlot: upload slot for image, video or audio inputs. Image/video reuse FrameSlot (drop, paste,
 * library); audio is a compact row with a file picker, drop, and an inline player.
 */
import * as React from "react";
import { AudioLines, Loader2, Upload, X } from "lucide-react";
import { Button, toast } from "@/components/ui";
import { FrameSlot } from "@/components/create/frame-slot";
import { api, ApiError } from "@/lib/api/client";
import type { AssetDTO } from "@/lib/api/types";
import { cn, formatDuration } from "@/lib/utils";

export function AssetSlot({
  label,
  accept,
  value,
  onChange,
  hint,
  aspect,
  disabled,
}: {
  label: string;
  accept: "image" | "video" | "audio";
  value: AssetDTO | null;
  onChange: (a: AssetDTO | null) => void;
  hint?: string;
  aspect?: string;
  disabled?: boolean;
}) {
  if (accept !== "audio") return <FrameSlot label={label} accept={accept} value={value} onChange={onChange} hint={hint} aspect={aspect} disabled={disabled} />;
  return <AudioSlot label={label} value={value} onChange={onChange} hint={hint} disabled={disabled} />;
}

function AudioSlot({ label, value, onChange, hint, disabled }: { label: string; value: AssetDTO | null; onChange: (a: AssetDTO | null) => void; hint?: string; disabled?: boolean }) {
  const ref = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);
  const [over, setOver] = React.useState(false);
  const take = async (file?: File | null) => {
    if (!file || disabled) return;
    if (!file.type.startsWith("audio/") && !file.type.startsWith("video/")) {
      toast.error("That file isn't audio");
      return;
    }
    setBusy(true);
    try {
      onChange(await api.upload(file));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Upload failed. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void take(e.dataTransfer.files?.[0]);
      }}
      className={cn("rounded-[6px] border bg-background p-3", value ? "border-border" : "border-dashed border-border-strong", over && "border-grade bg-[var(--daylight-soft)]")}
    >
      <input ref={ref} type="file" accept="audio/*" className="sr-only" tabIndex={-1} aria-label={label} onChange={(e) => void take(e.target.files?.[0])} />
      {value ? (
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2 text-[13px]">
            <span className="min-w-0 truncate font-medium">{value.title || "Audio"}</span>
            <span className="flex items-center gap-2">
              {value.durationMs ? <span className="t-data text-xs text-subtle">{formatDuration(value.durationMs)}</span> : null}
              <Button size="icon-xs" variant="ghost" aria-label={`Remove ${label}`} onClick={() => onChange(null)}>
                <X />
              </Button>
            </span>
          </div>
          <audio controls src={value.url} className="h-9 w-full" aria-label={label} />
        </div>
      ) : (
        <button type="button" disabled={disabled || busy} onClick={() => ref.current?.click()} className="flex w-full items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {busy ? <Loader2 className="size-5 animate-spin text-muted" aria-hidden /> : <AudioLines className="size-5 text-subtle" aria-hidden />}
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-medium">{busy ? "Uploading" : label}</span>
            <span className="block text-xs text-subtle">{hint ?? "Drop an audio file or choose one"}</span>
          </span>
          <Upload className="size-4 text-muted" aria-hidden />
        </button>
      )}
    </div>
  );
}
