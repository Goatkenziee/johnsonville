"use client";
/**
 * FrameSlot: an input media slot (start frame, end frame, source clip, reference).
 * Accepts drag-drop, paste (while focused or hovered), a file picker, or a pick from the
 * library (`LibraryPickerDialog`). Uploads go through `api.upload`.
 *
 *   <FrameSlot label="Start frame" accept="image" value={s.startFrame} onChange={(a) => c.set({ startFrame: a })} />
 */
import * as React from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { FolderOpen, ImageIcon, Loader2, Upload, Video, X } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Skeleton, toast } from "@/components/ui";
import { api, qk, ApiError } from "@/lib/api/client";
import type { AssetDTO } from "@/lib/api/types";
import { cn, formatDuration } from "@/lib/utils";

export type SlotAccept = "image" | "video";

const MIME: Record<SlotAccept, string> = { image: "image/png,image/jpeg,image/webp", video: "video/mp4,video/webm,video/quicktime" };

/** Upload one file and report friendly errors. */
export async function uploadFile(file: File, accept?: SlotAccept): Promise<AssetDTO | null> {
  if (accept && !file.type.startsWith(`${accept}/`)) {
    toast.error(accept === "image" ? "That file isn't an image" : "That file isn't a video");
    return null;
  }
  try {
    return await api.upload(file);
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : "Upload failed. Try again.");
    return null;
  }
}

/** Thumbnail URL for any asset (poster for video). */
export function assetThumb(a: AssetDTO | null | undefined): string | null {
  if (!a) return null;
  return a.thumbnailUrl ?? a.posterUrl ?? (a.kind === "image" ? a.url : null);
}

export interface FrameSlotProps {
  label: string;
  accept?: SlotAccept;
  value: AssetDTO | null;
  onChange: (a: AssetDTO | null) => void;
  /** Quiet line under the empty slot ("Drop an image or pick from library"). */
  hint?: string;
  disabled?: boolean;
  className?: string;
  /** CSS aspect ratio of the slot. */
  aspect?: string;
}

export function FrameSlot({ label, accept = "image", value, onChange, hint, disabled, className, aspect = "16 / 9" }: FrameSlotProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const zoneRef = React.useRef<HTMLDivElement>(null);
  const [over, setOver] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [pick, setPick] = React.useState(false);

  const take = React.useCallback(
    async (file: File | undefined | null) => {
      if (!file || disabled) return;
      setBusy(true);
      const a = await uploadFile(file, accept);
      setBusy(false);
      if (a) onChange(a);
    },
    [accept, disabled, onChange],
  );

  // Paste while the slot is hovered or focused.
  React.useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const el = zoneRef.current;
      if (!el || !(el.matches(":hover") || el.contains(document.activeElement))) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith(`${accept}/`));
      if (file) {
        e.preventDefault();
        void take(file);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [accept, take]);

  const thumb = assetThumb(value);
  const Icon = accept === "video" ? Video : ImageIcon;

  return (
    <div
      ref={zoneRef}
      className={cn(
        "group/slot relative overflow-hidden rounded-[6px] border bg-background transition-colors",
        value ? "border-border" : "border-dashed border-border-strong",
        over && "border-grade bg-[var(--daylight-soft)]",
        className,
      )}
      style={{ aspectRatio: aspect }}
      onDragOver={(e) => {
        if (disabled) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void take(e.dataTransfer.files?.[0]);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept={MIME[accept]}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          void take(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {value ? (
        <>
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={thumb} alt={`${label}: ${value.title ?? "selected"}`} className="absolute inset-0 size-full object-cover" />
          ) : value.kind === "video" ? (
            <video src={value.url} muted playsInline preload="metadata" className="absolute inset-0 size-full object-cover" aria-label={label} />
          ) : null}
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-5">
            <span className="text-xs font-semibold text-fg">{label}</span>
            {value.durationMs ? <span className="t-data text-xs text-muted">{formatDuration(value.durationMs)}</span> : null}
          </div>
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label={`Remove ${label.toLowerCase()}`}
            className="absolute right-1.5 top-1.5 inline-flex size-6 items-center justify-center rounded-[4px] bg-black/70 text-fg opacity-0 transition-opacity hover:bg-black focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover/slot:opacity-100 [@media(hover:none)]:opacity-100"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 p-2 text-center">
          {busy ? (
            <Loader2 className="size-4 animate-spin text-muted" aria-label="Uploading" />
          ) : (
            <>
              <button
                type="button"
                disabled={disabled}
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-[4px] px-1.5 text-[12.5px] font-semibold text-fg hover:text-grade focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                <Icon className="size-3.5" aria-hidden />
                {label}
              </button>
              <p className="text-[11.5px] leading-tight text-subtle">{hint ?? `Drop, paste or upload`}</p>
              <button
                type="button"
                disabled={disabled}
                onClick={() => setPick(true)}
                className="rounded-[4px] px-1.5 text-[11.5px] font-medium text-grade hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                Pick from library
              </button>
            </>
          )}
        </div>
      )}
      <LibraryPickerDialog
        open={pick}
        onOpenChange={setPick}
        kind={accept}
        title={`Choose ${label.toLowerCase()}`}
        onPick={(a) => onChange(a)}
        onUpload={() => inputRef.current?.click()}
      />
    </div>
  );
}

/**
 * Pick one asset from the library (uploads + generated outputs).
 *
 *   <LibraryPickerDialog open kind="image" onPick={(a) => ...} onOpenChange={...} />
 */
export function LibraryPickerDialog({
  open,
  onOpenChange,
  kind,
  onPick,
  onUpload,
  title = "Choose from library",
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kind: SlotAccept;
  onPick: (a: AssetDTO) => void;
  onUpload?: () => void;
  title?: string;
}) {
  const q = useInfiniteQuery({
    queryKey: qk.assets({ kind, picker: true }),
    queryFn: ({ pageParam }) => api.assets({ kind, cursor: pageParam, limit: 40 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: open,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" className="max-h-[86vh] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 p-0">
        <div className="border-b border-border px-5 pb-4 pt-5">
          <DialogTitle className="t-title text-[20px]">{title}</DialogTitle>
          <DialogDescription className="mt-1">Your uploads and generated {kind === "image" ? "images" : "videos"}.</DialogDescription>
        </div>
        <div className="min-h-[240px] overflow-y-auto p-4">
          {q.isLoading ? (
            <div className="grid grid-cols-3 gap-1 sm:grid-cols-5">
              {Array.from({ length: 10 }, (_, i) => (
                <Skeleton key={i} className="aspect-video rounded-[6px]" />
              ))}
            </div>
          ) : q.isError ? (
            <div className="grid place-items-center gap-3 py-16 text-center">
              <p className="text-sm text-muted">Couldn&apos;t load your library.</p>
              <Button size="sm" onClick={() => q.refetch()}>
                Retry
              </Button>
            </div>
          ) : items.length === 0 ? (
            <div className="grid place-items-center gap-3 py-16 text-center">
              <FolderOpen className="size-6 text-subtle" aria-hidden />
              <p className="text-sm text-muted">No {kind === "image" ? "images" : "videos"} in your library yet.</p>
              {onUpload ? (
                <Button
                  size="sm"
                  onClick={() => {
                    onOpenChange(false);
                    onUpload();
                  }}
                >
                  <Upload aria-hidden /> Upload
                </Button>
              ) : null}
            </div>
          ) : (
            <ul className="grid grid-cols-3 gap-1 sm:grid-cols-5" aria-label="Library">
              {items.map((a) => {
                const t = assetThumb(a);
                return (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onPick(a);
                        onOpenChange(false);
                      }}
                      className="group relative block aspect-video w-full overflow-hidden rounded-[6px] bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={a.title ?? `${a.kind} from ${new Date(a.createdAt).toLocaleDateString()}`}
                    >
                      {t ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={t} alt="" loading="lazy" className="size-full object-cover transition-opacity group-hover:opacity-80" />
                      ) : (
                        <video src={a.url} muted preload="metadata" className="size-full object-cover" />
                      )}
                      <span className="absolute inset-0 rounded-[6px] ring-inset group-hover:ring-1 group-hover:ring-grade" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {q.hasNextPage ? (
          <div className="border-t border-border p-3 text-center">
            <Button size="sm" variant="ghost" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
              Load more
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
