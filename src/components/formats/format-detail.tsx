"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Loader2, RefreshCw, Trash2 } from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Skeleton,
  Switch,
  toast,
} from "@/components/ui";
import { ApiError, api, qk } from "@/lib/api/client";
import type { FormatDTO } from "@/lib/api/types";
import type { FormatSpec } from "@/lib/director/format";
import { relativeTime } from "@/lib/utils";
import { EditText } from "./editable";
import { PLATFORM_LABEL, sourceLabel } from "./format-parts";
import { ProducePanel } from "./produce-panel";
import { SpecView } from "./spec-view";

export function FormatDetail({ id }: { id: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  const q = useQuery({
    queryKey: qk.format(id),
    queryFn: () => api.format(id),
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
    refetchInterval: (query) => (query.state.data?.status === "analyzing" ? 2500 : false),
  });
  const f = q.data;
  const editable = Boolean(f?.isOwner && !f.builtin && f.status === "ready");

  // Optimistic patch: merge locally, roll back on error.
  const patch = useMutation({
    mutationFn: (body: { name?: string; description?: string | null; isPublic?: boolean; spec?: Partial<FormatSpec> }) => api.updateFormat(id, body),
    onMutate: async (body) => {
      await qc.cancelQueries({ queryKey: qk.format(id) });
      const prev = qc.getQueryData<FormatDTO>(qk.format(id));
      if (prev) {
        qc.setQueryData<FormatDTO>(qk.format(id), {
          ...prev,
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.isPublic !== undefined ? { isPublic: body.isPublic } : {}),
          spec: prev.spec && body.spec ? ({ ...prev.spec, ...body.spec } as FormatSpec) : prev.spec,
        });
      }
      return { prev };
    },
    onError: (e, _b, ctx) => {
      if (ctx?.prev) qc.setQueryData(qk.format(id), ctx.prev);
      toast.error(e instanceof ApiError ? e.message : "Could not save that change.");
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: qk.formats }),
  });

  const save = useMutation({
    mutationFn: () => api.createFormat({ libraryId: id }),
    onSuccess: (nf) => {
      void qc.invalidateQueries({ queryKey: qk.formats });
      toast.success("Saved to your formats. You can edit it now.");
      router.push(`/app/formats/${encodeURIComponent(nf.id)}`);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not save this format."),
  });

  const reanalyze = useMutation({
    mutationFn: () => api.createFormat({ url: f?.sourceUrl ?? undefined, assetId: f?.sourceAssetId ?? undefined, notes: f?.sourceMeta.notes, name: f?.name }),
    onSuccess: (nf) => {
      void qc.invalidateQueries({ queryKey: qk.formats });
      router.push(`/app/formats/${encodeURIComponent(nf.id)}`);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not retry the analysis."),
  });

  const del = useMutation({
    mutationFn: () => api.deleteFormat(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.formats });
      toast.success("Format deleted");
      router.push("/app/formats");
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not delete the format."),
  });

  const onPatch = React.useCallback((spec: Partial<FormatSpec>) => patch.mutate({ spec }), [patch]);

  if (q.isLoading) {
    return (
      <Shell>
        <Skeleton className="h-9 w-72 rounded-[6px]" />
        <Skeleton className="mt-3 h-4 w-96 max-w-full rounded-[3px]" />
        <div className="mt-8 grid gap-1 lg:grid-cols-[minmax(0,1fr)_420px]">
          <Skeleton className="h-[420px] rounded-[6px]" />
          <Skeleton className="h-[420px] rounded-[6px]" />
        </div>
      </Shell>
    );
  }
  if (q.isError || !f) {
    const notFound = q.error instanceof ApiError && q.error.status === 404;
    return (
      <Shell>
        <EmptyState
          title={notFound ? "That format does not exist" : "This format did not load"}
          description={notFound ? "It may have been deleted, or it belongs to someone else." : "Check your connection and try again."}
          action={
            notFound ? (
              <Button asChild variant="outline">
                <Link href="/app/formats">Back to formats</Link>
              </Button>
            ) : (
              <Button variant="outline" onClick={() => void q.refetch()}>
                <RefreshCw /> Retry
              </Button>
            )
          }
        />
      </Shell>
    );
  }

  const src = f.sourceMeta;
  return (
    <Shell>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-3xl flex-1">
          {editable ? (
            <EditText label="format name" value={f.name} className="t-title text-[28px] leading-tight" onSave={(v) => v && patch.mutate({ name: v })} />
          ) : (
            <h1 className="t-title text-[28px] leading-tight">{f.name}</h1>
          )}
          {editable ? (
            <EditText label="description" multiline placeholder="Add a description" value={f.description ?? ""} className="mt-1 text-sm text-muted" onSave={(v) => patch.mutate({ description: v || null })} />
          ) : f.description ? (
            <p className="mt-1 text-sm text-muted">{f.description}</p>
          ) : null}
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-subtle">
            <span>{sourceLabel(f)}</span>
            {f.sourceUrl ? (
              <a href={f.sourceUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 rounded-sm text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {src.title ?? PLATFORM_LABEL[f.sourcePlatform]} <ExternalLink className="size-3" aria-hidden />
              </a>
            ) : null}
            {src.channel ? <span>{src.channel}</span> : null}
            {src.analyzer === "heuristic" ? <span title="Learned from measurements only; edit any field to refine it.">Basic analysis</span> : null}
            {f.usesCount > 0 ? <span className="t-data">{f.usesCount} {f.usesCount === 1 ? "production" : "productions"}</span> : null}
            {f.builtin ? null : <span>Updated {relativeTime(f.updatedAt)}</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {f.isOwner && !f.builtin && f.status === "ready" ? (
            <label className="mr-1 inline-flex items-center gap-2 text-[13px] text-muted">
              <Switch checked={f.isPublic} onCheckedChange={(v) => patch.mutate({ isPublic: v })} aria-label="Share this format publicly" />
              Public
            </label>
          ) : null}
          {f.builtin ? (
            <Button variant="outline" loading={save.isPending} onClick={() => save.mutate()}>
              Save to my formats
            </Button>
          ) : null}
          {f.isOwner && !f.builtin ? (
            <Button variant="ghost" size="icon" aria-label="Delete format" onClick={() => setConfirmDelete(true)}>
              <Trash2 />
            </Button>
          ) : null}
        </div>
      </header>

      {src.warnings?.length ? (
        <ul className="mt-4 space-y-1 rounded-[6px] border border-border bg-surface px-4 py-3 text-[13px] text-muted" aria-label="Analysis notes">
          {src.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      ) : null}

      {f.status === "analyzing" ? (
        <Analyzing f={f} />
      ) : f.status === "failed" || !f.spec ? (
        <div className="mt-8">
          <EmptyState
            title="Could not learn this format"
            description={f.error ?? "The analysis failed. Try again, or add a few notes about the format so the Director has something to work from."}
            action={
              <div className="flex gap-2">
                <Button variant="primary" loading={reanalyze.isPending} onClick={() => reanalyze.mutate()}>
                  <RefreshCw /> Retry
                </Button>
                <Button asChild variant="outline">
                  <Link href="/app/formats">Back to formats</Link>
                </Button>
              </div>
            }
          />
        </div>
      ) : (
        <div className="mt-6 grid items-start gap-1 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="order-2 min-w-0 lg:order-1">
            {editable ? <p className="mb-2 text-[12.5px] text-subtle">Click any field to edit. Changes apply to the next episode the Director writes.</p> : f.builtin ? <p className="mb-2 text-[12.5px] text-subtle">Starter formats are read-only. Save one to your formats to edit it.</p> : null}
            <SpecView spec={f.spec} editable={editable} onPatch={onPatch} />
          </div>
          <div className="order-1 lg:sticky lg:top-4 lg:order-2">
            <ProducePanel format={f} />
          </div>
        </div>
      )}

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Delete this format?</DialogTitle>
            <DialogDescription>
              Productions already made with &ldquo;{f.name}&rdquo; keep their episodes, but new episodes will no longer follow it.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Keep it
            </Button>
            <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>
              Delete format
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[1480px] px-4 pb-16 pt-5 md:px-6 md:pt-6">
      <Link href="/app/formats" className="mb-4 inline-flex items-center gap-1.5 rounded-sm text-[13px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ArrowLeft className="size-3.5" aria-hidden /> Formats
      </Link>
      {children}
    </div>
  );
}

function Analyzing({ f }: { f: FormatDTO }) {
  const src = f.sourceMeta;
  const media = src.thumbnailUrl ?? f.thumbnailUrl;
  return (
    <section className="mt-8 grid gap-4 rounded-[6px] border border-border bg-surface p-4 md:grid-cols-[320px_1fr] md:p-5" aria-live="polite" aria-busy>
      <div className="relative aspect-video overflow-hidden rounded-[6px] border border-border bg-background">
        {media ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={media} alt="" className="absolute inset-0 size-full object-cover opacity-60" />
        ) : null}
        <div className="absolute inset-0 grid place-items-center">
          <Loader2 className="size-6 animate-spin text-muted" aria-hidden />
        </div>
      </div>
      <div className="flex flex-col justify-center gap-3">
        <div>
          <h2 className="text-[17px] font-semibold">Learning this format</h2>
          <p className="mt-1 max-w-[60ch] text-[13.5px] text-muted">
            The Director is reading the reference: where the cuts fall, how the narrator speaks, how the story is built and what the music does. This page updates by itself when it is done.
          </p>
        </div>
        <ul className="space-y-1.5 text-[13px] text-muted">
          {src.title ? <li>Reference: {src.title}</li> : null}
          {src.channel ? <li>From {src.channel}</li> : null}
          {src.durationSec ? <li className="t-data">Length {Math.round(src.durationSec)}s</li> : null}
          {src.notes ? <li className="line-clamp-2">Your notes: {src.notes}</li> : null}
        </ul>
        <div className="h-1 w-full max-w-md overflow-hidden rounded-full bg-surface-2">
          <div className="h-full w-1/3 animate-[format-slide_1.6s_ease-in-out_infinite] rounded-full bg-fg/70 motion-reduce:animate-none" />
        </div>
      </div>
      <style>{`@keyframes format-slide{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}`}</style>
    </section>
  );
}
