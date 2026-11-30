"use client";
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Download, FolderOpen } from "lucide-react";
import { api, ApiError, qk } from "@/lib/api/client";
import type { RenderDTO } from "@/lib/api/types";
import type { RenderSettings } from "@/lib/timeline/schema";
import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Label, Progress, Segmented, Switch, toast,
} from "@/components/ui";

type Res = RenderSettings["resolution"];
const RES: Array<{ value: Res; label: string }> = [
  { value: "720p", label: "720p" },
  { value: "1080p", label: "1080p" },
  { value: "1440p", label: "1440p" },
  { value: "2160p", label: "4K" },
];

export function RenderDialog({
  open,
  onOpenChange,
  timelineId,
  preview,
  beforeRender,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  timelineId: string;
  /** Fast low-quality preview render instead of a final export. */
  preview: boolean;
  /** Called before the render starts, to flush unsaved edits. */
  beforeRender: () => Promise<boolean>;
}) {
  const [resolution, setResolution] = React.useState<Res>("1080p");
  const [format, setFormat] = React.useState<RenderSettings["format"]>("mp4");
  const [burn, setBurn] = React.useState(false);
  const [renderId, setRenderId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) setRenderId(null);
  }, [open, preview]);

  const start = useMutation({
    mutationFn: async () => {
      const saved = await beforeRender();
      if (!saved) throw new Error("Your edits could not be saved, so the render was not started.");
      return api.renderTimeline(timelineId, preview ? { preview: true, resolution: "720p", format: "mp4", burnSubtitles: true } : { resolution, format, burnSubtitles: burn, sidecarSubtitles: true });
    },
    onSuccess: (r) => setRenderId(r.id),
    onError: (e) => toast.error(e instanceof ApiError || e instanceof Error ? e.message : "Could not start the render."),
  });

  const render = useQuery({
    queryKey: renderId ? qk.render(renderId) : ["render", "none"],
    queryFn: () => api.render(renderId!),
    enabled: !!renderId,
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      return s === "queued" || s === "running" ? 1500 : false;
    },
  });
  const r: RenderDTO | undefined = render.data;
  const busy = start.isPending || (!!renderId && (!r || r.status === "queued" || r.status === "running"));

  return (
    <Dialog open={open} onOpenChange={(o) => (busy && !o ? onOpenChange(true) : onOpenChange(o))}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{preview ? "Render preview" : "Export"}</DialogTitle>
          <DialogDescription>{preview ? "A fast 720p render with captions so you can check the edit before the final export." : "Renders the timeline to a single video file in your library."}</DialogDescription>
        </DialogHeader>

        {!renderId ? (
          <div className="grid gap-4">
            {!preview ? (
              <>
                <div className="grid gap-1.5">
                  <Label>Resolution</Label>
                  <Segmented<Res> aria-label="Resolution" value={resolution} onValueChange={setResolution} options={RES} />
                </div>
                <div className="grid gap-1.5">
                  <Label>Format</Label>
                  <Segmented<RenderSettings["format"]> aria-label="Format" value={format} onValueChange={setFormat} options={[{ value: "mp4", label: "MP4" }, { value: "webm", label: "WebM" }, { value: "mov", label: "MOV" }]} />
                </div>
                <label className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    Burn in captions
                    <span className="block text-xs text-muted">Otherwise a separate subtitle file is saved next to the video.</span>
                  </span>
                  <Switch checked={burn} onCheckedChange={setBurn} aria-label="Burn in captions" />
                </label>
              </>
            ) : null}
          </div>
        ) : (
          <div className="grid gap-3" aria-live="polite">
            {!r || r.status === "queued" || r.status === "running" ? (
              <>
                <div className="flex justify-between text-sm">
                  <span>{r?.status === "running" ? "Rendering" : "Waiting in line"}</span>
                  <span className="t-data text-muted">{Math.round((r?.progress ?? 0) * 100)}%</span>
                </div>
                <Progress value={r?.progress ?? 0} tone="accent" />
                <p className="text-xs text-muted">You can close this. The render keeps going and shows up in your library.</p>
              </>
            ) : r.status === "succeeded" && r.output ? (
              <>
                {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                <video src={r.output.url} controls className="w-full rounded-md bg-black" />
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" asChild>
                    <a href={r.output.url} download>
                      <Download /> Download
                    </a>
                  </Button>
                  {r.subtitles ? (
                    <Button variant="outline" asChild>
                      <a href={r.subtitles.url} download>Subtitles</a>
                    </Button>
                  ) : null}
                  <Button variant="outline" asChild>
                    <Link href="/app/library">
                      <FolderOpen /> Open in library
                    </Link>
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex items-start gap-2 text-sm text-danger">
                <AlertTriangle className="mt-0.5 size-4 flex-none" />
                <span>{r.error ?? "The render failed."} Nothing was charged. Check the timeline for missing media and try again.</span>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          {!renderId ? (
            <>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button variant="primary" loading={start.isPending} onClick={() => start.mutate()}>
                {preview ? "Render preview" : "Export"}
              </Button>
            </>
          ) : (
            <>
              {r?.status === "failed" ? <Button variant="outline" onClick={() => setRenderId(null)}>Change settings</Button> : null}
              <Button variant="ghost" onClick={() => onOpenChange(false)}>{busy ? "Close, keep rendering" : "Done"}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
