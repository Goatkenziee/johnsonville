"use client";
/**
 * /app/library: every asset you own (uploads, generated outputs, renders).
 * Projects sidebar (graceful when the projects API is unavailable), kind + source filters,
 * a dense media grid, page-wide drop-to-upload, multi-select + delete, and a detail drawer
 * with Use as start frame / Animate / Upscale / Download.
 */
import * as React from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowUpRight, Check, Download, FolderOpen, ImagePlay, Layers, Trash2, Upload, X } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, Sheet, SheetContent, SheetDescription, SheetTitle, Skeleton, toast } from "@/components/ui";
import { PrintFrame } from "@/components/media/print-frame";
import { useTakeActions } from "@/components/media/take-actions";
import { assetThumb } from "@/components/create/frame-slot";
import { api, qk } from "@/lib/api/client";
import type { AssetDTO } from "@/lib/api/types";
import { cn, formatDuration, relativeTime } from "@/lib/utils";

type Kind = "all" | "image" | "video" | "audio";
type Source = "all" | "generation" | "upload";

const KINDS: Array<[Kind, string]> = [
  ["all", "All"],
  ["image", "Images"],
  ["video", "Videos"],
  ["audio", "Audio"],
];
const SOURCES: Array<[Source, string]> = [
  ["all", "Any source"],
  ["generation", "Generated"],
  ["upload", "Uploaded"],
];

function formatBytes(n: number | null) {
  if (!n) return "";
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function LibraryView() {
  const qc = useQueryClient();
  const [kind, setKind] = React.useState<Kind>("all");
  const [source, setSource] = React.useState<Source>("all");
  const [projectId, setProjectId] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [detail, setDetail] = React.useState<AssetDTO | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [uploading, setUploading] = React.useState(0);
  const [confirm, setConfirm] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const sentinel = React.useRef<HTMLDivElement>(null);
  const actions = useTakeActions();

  const filters = { kind: kind === "all" ? undefined : kind, source: source === "all" ? undefined : source, projectId: projectId ?? undefined };
  const q = useInfiniteQuery({
    queryKey: qk.assets(filters),
    queryFn: ({ pageParam }) => api.assets({ ...filters, cursor: pageParam, limit: 48 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const projects = useQuery({ queryKey: qk.projects, queryFn: api.projects, retry: false, staleTime: 60_000 });
  const items = React.useMemo(() => (q.data?.pages.flatMap((p) => p.items) ?? []).filter((a) => a.kind !== "subtitle" && a.kind !== "document"), [q.data]);

  React.useEffect(() => {
    const el = sentinel.current;
    if (!el || !q.hasNextPage) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting) && !q.isFetchingNextPage) void q.fetchNextPage();
    }, { rootMargin: "800px" });
    io.observe(el);
    return () => io.disconnect();
  }, [q, q.hasNextPage, q.isFetchingNextPage]);

  const upload = async (files: FileList | File[]) => {
    const list = [...files].filter((f) => /^(image|video|audio)\//.test(f.type));
    if (!list.length) {
      toast.error("Drop images, videos or audio files.");
      return;
    }
    setUploading((n) => n + list.length);
    let ok = 0;
    for (const f of list) {
      try {
        await api.upload(f, projectId ? { projectId } : undefined);
        ok++;
      } catch {
        toast.error(`Couldn't upload ${f.name}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (ok) toast.success(ok === 1 ? "Uploaded" : `Uploaded ${ok} files`);
    void qc.invalidateQueries({ queryKey: ["assets"] });
  };

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const selecting = selected.size > 0;

  const deleteSelected = async () => {
    setDeleting(true);
    let ok = 0;
    for (const id of selected) {
      try {
        await api.deleteAsset(id);
        ok++;
      } catch {
        /* reported below */
      }
    }
    setDeleting(false);
    setConfirm(false);
    if (ok < selected.size) toast.error(`${selected.size - ok} couldn't be deleted`);
    if (ok) toast.success(ok === 1 ? "Deleted" : `Deleted ${ok} items`);
    setSelected(new Set());
    void qc.invalidateQueries({ queryKey: ["assets"] });
  };

  const projectList = projects.data ?? [];

  return (
    <div
      className="relative lg:grid lg:h-full lg:grid-cols-[232px_minmax(0,1fr)]"
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
      }}
    >
      <input ref={fileRef} type="file" multiple accept="image/*,video/*,audio/*" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => e.target.files && void upload(e.target.files).then(() => (e.target.value = ""))} />

      {/* Projects */}
      <aside aria-label="Projects" className="hidden border-r border-border bg-surface lg:block lg:h-full lg:overflow-y-auto">
        <div className="p-4">
          <p className="mb-2 px-2 text-xs font-semibold text-subtle">Projects</p>
          <ul className="grid gap-0.5">
            <ProjectRow label="All work" active={projectId === null} onClick={() => setProjectId(null)} />
            {projects.isLoading ? (
              <li className="grid gap-1 px-2 py-1">
                <Skeleton className="h-6 rounded-[4px]" />
                <Skeleton className="h-6 rounded-[4px]" />
              </li>
            ) : projects.isError ? (
              <li className="px-2 py-2 text-xs text-subtle">Projects aren&apos;t available right now.</li>
            ) : (
              projectList.map((p) => <ProjectRow key={p.id} label={p.name} count={p.assetCount} cover={p.coverUrl} active={projectId === p.id} onClick={() => setProjectId(p.id)} />)
            )}
          </ul>
        </div>
      </aside>

      <div className="min-w-0 px-4 pb-16 sm:px-6 lg:h-full lg:overflow-y-auto">
        <div className="flex flex-wrap items-end justify-between gap-3 pt-6">
          <div>
            <h1 className="t-title text-[26px] leading-none">Library</h1>
            <p className="mt-2 text-sm text-muted">Uploads and everything you&apos;ve generated. Drop files anywhere to upload.</p>
          </div>
          <Button variant="outline" className="rounded-[6px]" onClick={() => fileRef.current?.click()} loading={uploading > 0}>
            {uploading ? null : <Upload aria-hidden />}
            {uploading ? `Uploading ${uploading}` : "Upload"}
          </Button>
        </div>

        <div className="sticky top-0 z-10 -mx-4 mt-4 flex flex-wrap items-center gap-2 border-b border-border bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
          {selecting ? (
            <>
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                aria-label="Clear selection"
                className="inline-flex size-8 items-center justify-center rounded-[6px] text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-4" aria-hidden />
              </button>
              <span className="text-sm font-semibold">{selected.size} selected</span>
              <Button size="sm" variant="ghost" className="rounded-[6px]" onClick={() => setSelected(new Set(items.map((a) => a.id)))}>
                Select all
              </Button>
              <Button size="sm" variant="danger" className="ml-auto rounded-[6px]" onClick={() => setConfirm(true)}>
                <Trash2 aria-hidden /> Delete
              </Button>
            </>
          ) : (
            <>
              <Pills value={kind} onChange={setKind} options={KINDS} label="Kind" />
              <Pills value={source} onChange={setSource} options={SOURCES} label="Source" />
              {projectList.length ? (
                <select
                  aria-label="Project"
                  value={projectId ?? ""}
                  onChange={(e) => setProjectId(e.target.value || null)}
                  className="h-8 rounded-[6px] border border-border-strong bg-surface px-2 text-[13px] text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
                >
                  <option value="">All work</option>
                  {projectList.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </>
          )}
        </div>

        <div className="pt-4">
          {q.isLoading ? (
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6" aria-busy aria-label="Loading library">
              {Array.from({ length: 12 }, (_, i) => (
                <Skeleton key={i} className="aspect-video rounded-[6px]" />
              ))}
            </div>
          ) : q.isError ? (
            <Empty icon={<AlertTriangle aria-hidden />} title="Couldn't load your library" body="Check your connection and try again.">
              <Button size="sm" onClick={() => q.refetch()}>
                Retry
              </Button>
            </Empty>
          ) : items.length === 0 ? (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="grid min-h-[340px] w-full place-items-center rounded-[6px] border border-dashed border-border-strong bg-surface/40 px-6 text-center hover:border-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="grid justify-items-center gap-2">
                <FolderOpen className="size-5 text-subtle" aria-hidden />
                <span className="text-[15px] font-semibold">{kind === "all" && source === "all" && !projectId ? "Your library is empty" : "Nothing here with these filters"}</span>
                <span className="text-sm text-muted">Drop images, videos or audio here, or click to upload. Generated media lands here too.</span>
              </span>
            </button>
          ) : (
            <ul className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6" aria-label="Assets">
              {items.map((a) => (
                <li key={a.id}>
                  <AssetTile
                    a={a}
                    selected={selected.has(a.id)}
                    selecting={selecting}
                    onToggle={() => toggle(a.id)}
                    onOpen={() => (selecting ? toggle(a.id) : setDetail(a))}
                  />
                </li>
              ))}
            </ul>
          )}
          <div ref={sentinel} aria-hidden className="h-px" />
          {q.isFetchingNextPage ? <p className="py-6 text-center text-sm text-subtle">Loading more</p> : null}
        </div>
      </div>

      {dragging ? (
        <div className="pointer-events-none fixed inset-0 z-40 grid place-items-center bg-black/70">
          <div className="grid justify-items-center gap-2 rounded-[6px] border border-grade bg-surface px-10 py-8 text-center">
            <Upload className="size-5 text-grade" aria-hidden />
            <p className="text-[15px] font-semibold">Drop to upload</p>
            <p className="text-sm text-muted">{projectId ? `Into ${projectList.find((p) => p.id === projectId)?.name ?? "this project"}` : "Into your library"}</p>
          </div>
        </div>
      ) : null}

      <AssetDrawer a={detail} onClose={() => setDetail(null)} actions={actions} />

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent size="sm">
          <DialogTitle className="text-lg">
            Delete {selected.size} {selected.size === 1 ? "item" : "items"}?
          </DialogTitle>
          <DialogDescription>They&apos;re removed from your library and any project. This can&apos;t be undone.</DialogDescription>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Keep
            </Button>
            <Button variant="danger" loading={deleting} onClick={() => void deleteSelected()}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {actions.confirmDialog}
    </div>
  );
}

function ProjectRow({ label, count, cover, active, onClick }: { label: string; count?: number; cover?: string | null; active: boolean; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-current={active || undefined}
        className={cn(
          "flex h-9 w-full items-center gap-2.5 rounded-[6px] px-2 text-left text-[13.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg",
        )}
      >
        <span className="inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-elevated">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cover} alt="" className="size-full object-cover" />
          ) : (
            <Layers className="size-3.5 text-subtle" aria-hidden />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate font-[560]">{label}</span>
        {count != null ? <span className="t-data text-xs text-subtle">{count}</span> : null}
      </button>
    </li>
  );
}

function Pills<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: Array<[T, string]>; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex overflow-hidden rounded-[6px] border border-border-strong">
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "h-8 border-r border-border-strong px-3 text-[13px] font-[560] transition-colors last:border-r-0 focus-visible:relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            value === v ? "bg-[var(--daylight-soft)] text-grade" : "text-muted hover:text-fg",
          )}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

function AssetTile({ a, selected, selecting, onToggle, onOpen }: { a: AssetDTO; selected: boolean; selecting: boolean; onToggle: () => void; onOpen: () => void }) {
  const thumb = assetThumb(a);
  return (
    <div className="group/tile relative">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${a.title ?? (a.kind === "image" ? "Image" : a.kind === "video" ? "Video" : "Audio")}, ${relativeTime(a.createdAt)}`}
        className={cn("block w-full rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background", selected && "ring-2 ring-grade ring-offset-2 ring-offset-background")}
      >
        {a.kind === "audio" ? (
          <span className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-[6px] border border-border bg-surface p-3">
            <audio src={a.url} controls preload="none" className="w-full" onClick={(e) => e.stopPropagation()} />
            <span className="w-full truncate text-center text-xs text-muted">{a.title ?? "Audio"}</span>
          </span>
        ) : (
          <PrintFrame
            state="printed"
            imageSrc={thumb}
            videoSrc={a.kind === "video" ? a.url : null}
            aspect="16 / 9"
            alt=""
            badge={a.kind === "video" && a.durationMs ? formatDuration(a.durationMs) : undefined}
            className="overflow-hidden rounded-[6px]"
          />
        )}
      </button>
      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-label={selected ? "Deselect" : "Select"}
        onClick={onToggle}
        className={cn(
          "absolute left-2 top-2 z-10 inline-flex size-5 items-center justify-center rounded-[4px] border transition-opacity focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          selected ? "border-grade bg-grade text-grade-fg opacity-100" : "border-white/70 bg-black/50 text-transparent opacity-0 group-hover/tile:opacity-100 [@media(hover:none)]:opacity-100",
          selecting && "opacity-100",
        )}
      >
        <Check className="size-3.5" strokeWidth={3} aria-hidden />
      </button>
      {a.source === "upload" ? <span className="pointer-events-none absolute bottom-2 left-2 rounded-[3px] bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-fg">Upload</span> : null}
    </div>
  );
}

function AssetDrawer({ a, onClose, actions }: { a: AssetDTO | null; onClose: () => void; actions: ReturnType<typeof useTakeActions> }) {
  const qc = useQueryClient();
  const [deleting, setDeleting] = React.useState(false);
  const act = "inline-flex h-9 items-center gap-2 rounded-[6px] border border-border-strong px-3 text-[13px] font-[560] text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4";
  return (
    <Sheet open={!!a} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-[min(100vw,460px)] gap-0 bg-surface p-0">
        {a ? (
          <>
            <div className="grid min-h-[220px] place-items-center bg-black">
              {a.kind === "video" ? (
                <video key={a.id} src={a.url} poster={a.posterUrl ?? undefined} controls autoPlay muted loop playsInline className="max-h-[50vh] w-full" />
              ) : a.kind === "audio" ? (
                <audio src={a.url} controls className="w-[90%]" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.url} alt={a.title ?? ""} className="max-h-[50vh] w-full object-contain" />
              )}
            </div>
            <div className="grid gap-5 overflow-y-auto p-5">
              <div>
                <SheetTitle className="t-title text-[20px]">{a.title ?? (a.kind === "image" ? "Image" : a.kind === "video" ? "Video" : "Audio")}</SheetTitle>
                <SheetDescription className="mt-1">
                  {a.source === "upload" ? "Uploaded" : a.source === "generation" ? "Generated" : a.source === "render" ? "Rendered" : "Added"} {relativeTime(a.createdAt)}
                </SheetDescription>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4">
                {(
                  [
                    ["Type", a.mime],
                    a.width && a.height ? ["Size", `${a.width}×${a.height}`] : null,
                    a.durationMs ? ["Length", formatDuration(a.durationMs)] : null,
                    a.sizeBytes ? ["File", formatBytes(a.sizeBytes)] : null,
                  ].filter(Boolean) as Array<[string, string]>
                ).map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-[11.5px] text-subtle">{k}</dt>
                    <dd className="t-data truncate text-[13px] font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                {a.kind === "image" ? (
                  <>
                    <button type="button" className={act} onClick={() => actions.useAsStartFrame(a)}>
                      <ImagePlay aria-hidden /> Use as start frame
                    </button>
                    <button type="button" className={act} onClick={() => actions.animate(a)}>
                      <ImagePlay aria-hidden /> Animate
                    </button>
                  </>
                ) : null}
                {a.kind !== "audio" ? (
                  <button type="button" className={act} onClick={() => void actions.upscale(a)}>
                    <ArrowUpRight aria-hidden /> Upscale
                  </button>
                ) : null}
                <button type="button" className={act} onClick={() => actions.download(a)}>
                  <Download aria-hidden /> Download
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  className={cn(act, "text-danger hover:text-danger disabled:opacity-50")}
                  onClick={async () => {
                    setDeleting(true);
                    try {
                      await api.deleteAsset(a.id);
                      toast.success("Deleted");
                      void qc.invalidateQueries({ queryKey: ["assets"] });
                      onClose();
                    } catch {
                      toast.error("Couldn't delete.");
                    } finally {
                      setDeleting(false);
                    }
                  }}
                >
                  <Trash2 aria-hidden /> Delete
                </button>
              </div>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Empty({ icon, title, body, children }: { icon: React.ReactNode; title: string; body: string; children?: React.ReactNode }) {
  return (
    <div className="grid min-h-[300px] place-items-center rounded-[6px] border border-border bg-surface/40 px-6 text-center">
      <div className="grid justify-items-center gap-2">
        <span className="text-subtle [&_svg]:size-5">{icon}</span>
        <p className="text-[15px] font-semibold">{title}</p>
        <p className="text-sm text-muted">{body}</p>
        {children ? <div className="mt-2">{children}</div> : null}
      </div>
    </div>
  );
}
