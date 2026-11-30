"use client";
import * as React from "react";
import Link from "next/link";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AudioLines, Download, ExternalLink, RefreshCw, Repeat2, Trash2, Video as VideoIcon, FastForward, Copy } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Segmented, Skeleton, Tooltip, toast } from "@/components/ui";
import { PrintFrame, printStateFor } from "@/components/media/print-frame";
import { stillOf, visualOutput } from "@/components/marketing/media";
import { ApiError, api, qk } from "@/lib/api/client";
import type { GenerationDTO } from "@/lib/api/types";
import { TASK_MODALITY } from "@/lib/types/generation";
import { formatCredits, formatDuration, relativeTime } from "@/lib/utils";

type Filter = "all" | "video" | "image" | "audio";

export function modalityOf(g: GenerationDTO): "video" | "image" | "audio" {
  const m = TASK_MODALITY[g.kind];
  return m === "video" || m === "image" || m === "audio" ? m : "image";
}

const KIND_LABEL = (k: string) => {
  const t = k.replace(/-/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export function recreateHref(g: GenerationDTO) {
  const m = modalityOf(g);
  return m === "audio" ? `/app/voices?recreate=${g.id}` : `/app/${m}?recreate=${g.id}`;
}

export function ClipsGrid() {
  const [filter, setFilter] = React.useState<Filter>("all");
  const [openId, setOpenId] = React.useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: qk.generations({ dashboard: true, filter }),
    queryFn: ({ pageParam }) => api.listGenerations({ limit: 36, excludeProductions: true, modality: filter === "all" ? undefined : filter, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    retry: false,
  });
  const items = React.useMemo(() => (q.data?.pages.flatMap((p) => p.items) ?? []).filter((g) => g.kind !== "speech-to-text" && g.status !== "canceled"), [q.data]);
  const open = items.find((g) => g.id === openId) ?? null;

  return (
    <section className="mt-10" aria-label="Your clips">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold">Your clips</h2>
        <div className="flex items-center gap-3">
          <Segmented<Filter>
            size="sm"
            aria-label="Filter clips"
            value={filter}
            onValueChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "video", label: "Video" },
              { value: "image", label: "Image" },
              { value: "audio", label: "Audio" },
            ]}
          />
          <Link href="/app/library" className="hidden rounded-sm text-[13px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline">
            Library
          </Link>
        </div>
      </div>

      {q.isLoading ? (
        <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} className="aspect-video rounded-[6px]" />
          ))}
        </div>
      ) : q.isError ? (
        <div className="flex items-center justify-between gap-4 rounded-[6px] border border-border bg-surface p-5">
          <p className="text-sm text-muted">Your clips did not load. Check your connection and try again.</p>
          <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
            <RefreshCw /> Retry
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="grid grid-cols-2 gap-1 md:grid-cols-4">
          <Link href="/app/video" className="flex aspect-video flex-col items-center justify-center gap-2 rounded-[6px] border border-border bg-surface text-[13px] text-muted outline-none hover:border-border-strong hover:text-fg focus-visible:ring-2 focus-visible:ring-ring">
            <VideoIcon className="size-5" strokeWidth={1.6} aria-hidden /> Generate a video
          </Link>
          <Link href="/app/image" className="flex aspect-video flex-col items-center justify-center gap-2 rounded-[6px] border border-border bg-surface text-[13px] text-muted outline-none hover:border-border-strong hover:text-fg focus-visible:ring-2 focus-visible:ring-ring">
            <AudioLines className="size-5" strokeWidth={1.6} aria-hidden /> Generate an image
          </Link>
          <p className="col-span-2 self-center px-2 text-[13px] text-subtle">
            {filter === "all" ? "Everything you generate lands here and in your library." : "Nothing of this type yet."}
          </p>
        </div>
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-1 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {items.map((g) => (
              <li key={g.id}>
                <ClipTile g={g} onOpen={() => setOpenId(g.id)} />
              </li>
            ))}
          </ul>
          {q.hasNextPage ? (
            <div className="mt-4 flex justify-center">
              <Button variant="outline" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
                Show more
              </Button>
            </div>
          ) : null}
        </>
      )}

      {open ? <ClipDialog g={open} onClose={() => setOpenId(null)} /> : null}
    </section>
  );
}

function ClipTile({ g, onOpen }: { g: GenerationDTO; onOpen: () => void }) {
  const out = visualOutput(g);
  const state = printStateFor(g.status);
  const audio = modalityOf(g) === "audio";
  const label = `${g.modelName}: ${g.prompt ?? "untitled"}. ${state === "printed" ? "Open details" : state === "ng" ? "Failed" : "In progress"}`;
  return (
    <div className="group relative">
      <button type="button" onClick={onOpen} aria-label={label} className="block w-full overflow-hidden rounded-[6px] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {audio ? (
          <div className="flex aspect-video flex-col justify-between border border-border bg-surface p-3">
            <span className="inline-flex items-center gap-1.5 text-[12px] text-subtle">
              <AudioLines className="size-3.5" aria-hidden /> {KIND_LABEL(g.kind)}
            </span>
            <span className="line-clamp-3 text-[13px] text-muted">{g.prompt ?? g.modelName}</span>
          </div>
        ) : (
          <PrintFrame
            state={state}
            progress={g.progress}
            imageSrc={stillOf(out)}
            videoSrc={out?.kind === "video" ? out.url : null}
            aspect="16 / 9"
            alt={g.prompt ?? ""}
            label={state === "queued" ? "Queued" : state === "developing" ? `${Math.round(g.progress * 100)}%` : undefined}
            badge={out?.kind === "video" && out.durationMs ? formatDuration(out.durationMs) : undefined}
            className="rounded-[6px]"
          />
        )}
      </button>
      {state === "printed" ? (
        <Tooltip content="Recreate">
          <Link
            href={recreateHref(g)}
            aria-label={`Recreate: ${g.prompt ?? g.modelName}`}
            className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-[6px] bg-black/70 text-fg opacity-0 outline-none backdrop-blur transition-opacity hover:bg-black/85 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100"
          >
            <Repeat2 className="size-3.5" />
          </Link>
        </Tooltip>
      ) : null}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-3 py-2 text-[13px]">
      <dt className="text-subtle">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** Detail view of one clip: the media, how it was made, and what you can do next. */
export function ClipDialog({ g, onClose }: { g: GenerationDTO; onClose: () => void }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = React.useState(false);
  const modality = modalityOf(g);
  const out = g.outputs[0] ?? null;
  const visual = visualOutput(g);
  const p = g.params;

  const extendModels = useQuery({
    queryKey: qk.models({ kind: "extend-video" }),
    queryFn: () => api.models({ kind: "extend-video" }),
    enabled: modality === "video" && g.status === "succeeded",
    staleTime: 60_000,
  });
  const extendModel = (extendModels.data ?? []).find((m) => m.available) ?? null;

  const extend = useMutation({
    mutationFn: () =>
      api.createGeneration({
        kind: "extend-video",
        modelId: extendModel!.id,
        params: { prompt: g.prompt ?? undefined, aspectRatio: p.aspectRatio },
        inputs: [{ role: "source_video", assetId: out!.id }],
        parentId: g.id,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["generations"] });
      toast.success("Extending this clip. It will appear in your clips when done.");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not extend this clip."),
  });

  const del = useMutation({
    mutationFn: () => api.deleteGeneration(g.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["generations"] });
      toast.success("Deleted");
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not delete this clip."),
  });

  const meta: Array<[string, React.ReactNode]> = [];
  if (p.aspectRatio) meta.push(["Aspect ratio", <span key="a" className="t-data">{p.aspectRatio}</span>]);
  if (p.resolution) meta.push(["Resolution", <span key="r" className="t-data">{p.resolution}</span>]);
  if (p.durationSec) meta.push(["Requested", <span key="d" className="t-data">{p.durationSec}s</span>]);
  if (p.seed !== undefined) meta.push(["Seed", <span key="s" className="t-data">{p.seed}</span>]);
  if (p.numOutputs && p.numOutputs > 1) meta.push(["Variations", <span key="n" className="t-data">{p.numOutputs}</span>]);

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent size="xl" className="max-h-[92vh] gap-0 overflow-hidden p-0 md:grid md:grid-cols-[minmax(0,1fr)_380px]">
          <DialogHeader className="sr-only">
            <DialogTitle>{g.prompt ?? g.modelName}</DialogTitle>
            <DialogDescription>Clip details</DialogDescription>
          </DialogHeader>
          <div className="flex min-h-[240px] items-center justify-center bg-black md:max-h-[92vh]">
            {g.status !== "succeeded" || !out ? (
              <p className="px-6 text-center text-[13px] text-muted">{g.status === "failed" ? (g.error ?? "This take failed. You were not billed.") : "Still generating."}</p>
            ) : modality === "video" ? (
              <video key={out.id} src={out.url} poster={stillOf(out) ?? undefined} controls autoPlay loop playsInline className="max-h-[70vh] w-full object-contain md:max-h-[92vh]" />
            ) : modality === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={out.url} alt={g.prompt ?? ""} className="max-h-[70vh] w-full object-contain md:max-h-[92vh]" />
            ) : (
              <div className="w-full p-6">
                <audio src={out.url} controls className="w-full" />
              </div>
            )}
          </div>

          <div className="flex min-h-0 flex-col overflow-y-auto border-t border-border md:max-h-[92vh] md:border-l md:border-t-0">
            <div className="space-y-4 p-5">
              <div>
                <p className="text-[12.5px] text-subtle">
                  {modality === "video" ? "Video" : modality === "image" ? "Image" : "Audio"}, {KIND_LABEL(g.kind).toLowerCase()}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {g.status === "succeeded" ? (
                    <>
                      <Button asChild variant="primary" size="sm">
                        <Link href={recreateHref(g)}>
                          <Repeat2 /> Recreate
                        </Link>
                      </Button>
                      {modality === "video" ? (
                        <Tooltip content={extendModel ? `Continue the shot with ${extendModel.name}` : extendModels.isLoading ? "Checking models" : "No model that can extend clips is available. Add a provider key in Integrations."}>
                          <span>
                            <Button variant="secondary" size="sm" disabled={!extendModel} loading={extend.isPending} onClick={() => extend.mutate()}>
                              <FastForward /> Extend
                            </Button>
                          </span>
                        </Tooltip>
                      ) : null}
                      {out ? (
                        <Button asChild variant="secondary" size="sm">
                          <a href={out.url} download target="_blank" rel="noreferrer">
                            <Download /> Download
                          </a>
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                  <Button variant="ghost" size="sm" onClick={() => setConfirm(true)}>
                    <Trash2 /> Delete
                  </Button>
                </div>
              </div>

              {g.prompt ? (
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <h3 className="text-[12.5px] font-medium text-muted">Prompt</h3>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(g.prompt ?? "").then(() => toast.success("Prompt copied"));
                      }}
                      className="inline-flex items-center gap-1 rounded-sm text-[12px] text-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Copy className="size-3" aria-hidden /> Copy
                    </button>
                  </div>
                  <p className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-[6px] border border-border bg-background px-3 py-2 text-[13.5px] leading-relaxed">{g.prompt}</p>
                </div>
              ) : null}

              <dl className="divide-y divide-border border-y border-border">
                <Row label="Model">
                  {g.modelName}
                  {g.provider ? <span className="text-subtle"> {g.provider}</span> : null}
                </Row>
                {visual?.durationMs || out?.durationMs ? <Row label="Duration"><span className="t-data">{formatDuration((visual ?? out)?.durationMs)}</span></Row> : null}
                {visual?.width && visual.height ? <Row label="Size"><span className="t-data">{visual.width} x {visual.height}</span></Row> : null}
                {meta.map(([l, v]) => (
                  <Row key={l} label={l}>
                    {v}
                  </Row>
                ))}
                <Row label="Cost">
                  <span className="t-data">{g.billing === "mock" || g.billing === "free" ? "Free" : `${formatCredits(g.costCredits)} credits`}</span>
                  {g.billing === "mock" ? <span className="text-subtle"> offline preview</span> : g.billing === "byok" ? <span className="text-subtle"> your own key</span> : null}
                </Row>
                {g.inputs.length ? (
                  <Row label="Made from">
                    {g.inputs.map((i) => i.role.replace(/_/g, " ")).join(", ")}
                  </Row>
                ) : null}
                {g.appSlug ? (
                  <Row label="Template">
                    <Link href={`/app/templates/${g.appSlug}`} className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-grade">
                      {g.appSlug} <ExternalLink className="size-3" aria-hidden />
                    </Link>
                  </Row>
                ) : null}
                {g.parentId ? <Row label="Remix of"><span className="t-data text-subtle">{g.parentId.slice(0, 10)}</span></Row> : null}
                <Row label="Created">{relativeTime(g.createdAt)}</Row>
              </dl>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Delete this clip?</DialogTitle>
            <DialogDescription>It is removed from your clips and library. Anything already exported stays where you put it.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Keep it
            </Button>
            <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>
              Delete clip
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

