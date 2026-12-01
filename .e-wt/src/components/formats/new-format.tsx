"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileVideo, Link2, Upload, X } from "lucide-react";
import { Button, Input, Textarea, toast } from "@/components/ui";
import { ApiError, api, qk } from "@/lib/api/client";
import { cn } from "@/lib/utils";

export function normalizeUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    return u.hostname.includes(".") ? u.toString() : null;
  } catch {
    return null;
  }
}

/** "Make videos like this": a reference link and/or clip plus notes, analyzed into a format. */
export function NewFormatPanel({ className }: { className?: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [url, setUrl] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  const [notes, setNotes] = React.useState("");
  const [drag, setDrag] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const cleanUrl = normalizeUrl(url);
  const urlBad = url.trim().length > 0 && !cleanUrl;
  const canSubmit = !urlBad && Boolean(cleanUrl || file || notes.trim().length >= 3);

  const pick = (f: File | null | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("video/")) {
      setError("That file is not a video. Upload an MP4, MOV or WebM clip.");
      return;
    }
    setError(null);
    setFile(f);
  };

  const submit = useMutation({
    mutationFn: async () => {
      let assetId: string | undefined;
      if (file) assetId = (await api.upload(file)).id;
      return api.createFormat({ url: cleanUrl ?? undefined, assetId, notes: notes.trim() || undefined });
    },
    onSuccess: (f) => {
      void qc.invalidateQueries({ queryKey: qk.formats });
      toast.success("Learning this format. It usually takes under a minute.");
      router.push(`/app/formats/${encodeURIComponent(f.id)}`);
    },
    onError: (e) => {
      const msg = e instanceof ApiError ? e.message : "Could not start the analysis. Try again.";
      setError(msg);
      toast.error(msg);
    },
  });

  const onPaste = (e: React.ClipboardEvent) => {
    const f = Array.from(e.clipboardData.files).find((x) => x.type.startsWith("video/"));
    if (f) {
      e.preventDefault();
      pick(f);
    }
  };

  return (
    <section
      aria-label="Make videos like this"
      onPaste={onPaste}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        pick(e.dataTransfer.files[0]);
      }}
      className={cn("rounded-[6px] border bg-surface p-4 transition-colors md:p-5", drag ? "border-ring" : "border-border", className)}
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="t-title text-[22px] leading-tight">Make videos like this</h2>
          <p className="mt-1 max-w-[62ch] text-[13.5px] text-muted">
            Show the Director a reference story video. It learns the structure, narration, pacing, look and music, then keeps producing new episodes in that format.
          </p>
        </div>
      </div>

      <form
        className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) submit.mutate();
        }}
      >
        <div className="space-y-3">
          <div>
            <label htmlFor="fmt-url" className="mb-1.5 block text-[12.5px] font-medium text-muted">
              YouTube or TikTok link
            </label>
            <div className="relative">
              <Link2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
              <Input
                id="fmt-url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste a link to the video"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setError(null);
                }}
                aria-invalid={urlBad || undefined}
                className="pl-9"
              />
            </div>
            {urlBad ? <p className="mt-1 text-[12.5px] text-danger">That does not look like a link.</p> : null}
          </div>

          <div>
            <span className="mb-1.5 block text-[12.5px] font-medium text-muted">Or a reference clip</span>
            <input ref={fileRef} type="file" accept="video/*" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} aria-label="Upload a reference clip" />
            {file ? (
              <div className="flex items-center gap-3 rounded-[6px] border border-border bg-background px-3 py-2.5">
                <FileVideo className="size-4 flex-none text-muted" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px]">{file.name}</p>
                  <p className="t-data text-[12px] text-subtle">{(file.size / 1_000_000).toFixed(1)} MB</p>
                </div>
                <Button type="button" variant="ghost" size="icon-xs" onClick={() => setFile(null)} aria-label="Remove clip">
                  <X />
                </Button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex h-[58px] w-full items-center justify-center gap-2 rounded-[6px] border border-dashed border-border-strong text-[13px] text-muted outline-none transition-colors hover:bg-surface-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Upload className="size-4" aria-hidden /> Drop, paste or choose a video file
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex-1">
            <label htmlFor="fmt-notes" className="mb-1.5 block text-[12.5px] font-medium text-muted">
              Notes (optional)
            </label>
            <Textarea
              id="fmt-notes"
              rows={4}
              maxLength={4000}
              placeholder="What to keep, what to change. For example: keep the twist ending and the calm narrator, but set every story in space."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="min-h-[118px] resize-none"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <p className={cn("text-[12.5px]", error ? "text-danger" : "text-subtle")} role={error ? "alert" : undefined}>
              {error ?? (canSubmit ? "Ready to analyze." : "Add a link, a clip or a few notes to start.")}
            </p>
            <Button type="submit" variant="primary" loading={submit.isPending} disabled={!canSubmit}>
              {submit.isPending ? (file ? "Uploading" : "Starting") : "Learn this format"}
            </Button>
          </div>
        </div>
      </form>
    </section>
  );
}
