"use client";
import * as React from "react";
import Link from "next/link";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Check, Copy, Download, Heart, ImageIcon, Play, RefreshCw } from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Segmented,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  toast,
} from "@/components/ui";
import { ApiError, api, qk } from "@/lib/api/client";
import type { GenerationDTO } from "@/lib/api/types";
import { cn, formatDuration, relativeTime } from "@/lib/utils";
import { Masonry, ratioOf, stillOf, useReducedMotion, visualOutput } from "./media";

type Modality = "all" | "video" | "image";

function ShowcaseTile({ g, onOpen }: { g: GenerationDTO; onOpen: (g: GenerationDTO) => void }) {
  const out = visualOutput(g);
  const still = stillOf(out);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const [hover, setHover] = React.useState(false);
  const reduced = useReducedMotion();
  const isVideo = out?.kind === "video";

  React.useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (hover && !reduced) {
      v.currentTime = 0;
      void v.play().catch(() => {});
    } else v.pause();
  }, [hover, reduced]);

  return (
    <button
      type="button"
      onClick={() => onOpen(g)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      className="group relative block w-full overflow-hidden rounded-[6px] bg-surface text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      style={{ aspectRatio: String(ratioOf(g)) }}
      aria-label={`${g.prompt ?? "Untitled"}. ${g.modelName}${isVideo ? ", video" : ", image"}. Open details`}
    >
      {still ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={still} alt="" loading="lazy" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      ) : null}
      {isVideo && out ? (
        <video
          ref={videoRef}
          src={out.url}
          muted
          loop
          playsInline
          preload="none"
          aria-hidden
          className={cn("absolute inset-0 h-full w-full object-cover transition-opacity duration-200", hover ? "opacity-100" : "opacity-0")}
        />
      ) : null}
      {isVideo ? (
        <span className="absolute right-2 top-2 inline-flex h-6 items-center gap-1 rounded-[3px] bg-black/65 px-1.5 text-[11.5px] font-semibold text-fg">
          <Play className="size-3 fill-current" aria-hidden />
          <span className="t-data">{out?.durationMs ? formatDuration(out.durationMs) : "Video"}</span>
        </span>
      ) : null}
      <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 bg-gradient-to-t from-black/85 to-transparent px-3 pb-2.5 pt-10 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
        <span className="line-clamp-2 text-[12.5px] leading-snug text-fg">{g.prompt}</span>
        <span className="flex-none text-[11.5px] text-muted">{g.modelName}</span>
      </span>
    </button>
  );
}

function recreateHref(g: GenerationDTO): string {
  const out = visualOutput(g);
  const video = out?.kind === "video" || g.kind.includes("video");
  return `${video ? "/app/video" : "/app/image"}?recreate=${encodeURIComponent(g.id)}`;
}

function DetailDialog({ g, signedIn, onClose }: { g: GenerationDTO | null; signedIn: boolean; onClose: () => void }) {
  const [liked, setLiked] = React.useState<Record<string, { liked: boolean; count: number }>>({});
  const [copied, setCopied] = React.useState(false);
  const out = g ? visualOutput(g) : null;
  const like = g ? liked[g.id] : undefined;

  async function toggleLike() {
    if (!g) return;
    const was = like?.liked ?? false;
    try {
      const r = was ? await api.unlike(g.id) : await api.like(g.id);
      setLiked((m) => ({ ...m, [g.id]: { liked: r.liked, count: r.likesCount } }));
    } catch (e) {
      toast.error(e instanceof ApiError && e.status === 401 ? "Sign in to like takes." : "Couldn't save that like. Try again.");
    }
  }

  const slate: Array<[string, React.ReactNode]> = g
    ? [
        ["Model", g.modelName],
        ["Type", (() => { const s = g.kind.replace(/-/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); })()],
        ...(g.params.aspectRatio ? [["Frame", <span key="f" className="t-data">{g.params.aspectRatio}</span>] as [string, React.ReactNode]] : []),
        ...(out?.durationMs ? [["Length", <span key="l" className="t-data">{formatDuration(out.durationMs)}</span>] as [string, React.ReactNode]] : []),
        ...(out?.width && out?.height
          ? [["Size", <span key="s" className="t-data">{`${out.width}×${out.height}`}</span>] as [string, React.ReactNode]]
          : []),
        ...(g.params.seed !== undefined ? [["Seed", <span key="sd" className="t-data">{String(g.params.seed)}</span>] as [string, React.ReactNode]] : []),
        ["Made", relativeTime(g.completedAt ?? g.createdAt)],
      ]
    : [];

  return (
    <Dialog open={!!g} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl" className="max-h-[94dvh] gap-0 overflow-y-auto p-0 lg:grid-cols-[minmax(0,1fr)_340px] lg:overflow-hidden">
        {g ? (
          <>
            <div className="flex min-h-[240px] items-center justify-center bg-background lg:max-h-[88dvh]">
              {out?.kind === "video" ? (
                <video key={out.url} src={out.url} poster={stillOf(out) ?? undefined} controls autoPlay muted loop playsInline className="max-h-[70dvh] w-full object-contain lg:max-h-[88dvh]" />
              ) : out ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={out.url} alt={g.prompt ?? ""} className="max-h-[70dvh] w-full object-contain lg:max-h-[88dvh]" />
              ) : null}
            </div>
            <div className="flex flex-col gap-5 border-t border-border p-5 lg:overflow-y-auto lg:border-l lg:border-t-0">
              <div className="pr-8">
                <DialogTitle className="text-[15px] font-semibold">{g.modelName}</DialogTitle>
                <DialogDescription className="mt-2 whitespace-pre-wrap text-[14px] leading-relaxed text-fg">{g.prompt || "No prompt"}</DialogDescription>
              </div>
              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border text-[13px]">
                {slate.map(([k, v]) => (
                  <div key={k} className="bg-elevated px-3 py-2">
                    <dt className="text-[11.5px] text-subtle">{k}</dt>
                    <dd className="mt-0.5 truncate text-fg">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-auto grid gap-2">
                <Button asChild variant="primary" size="lg">
                  <Link href={signedIn ? recreateHref(g) : `/signup?next=${encodeURIComponent(recreateHref(g))}`}>
                    <RefreshCw /> Recreate
                  </Link>
                </Button>
                <div className="grid grid-cols-3 gap-2">
                  {signedIn ? (
                    <Button variant="secondary" onClick={() => void toggleLike()} aria-pressed={like?.liked ?? false}>
                      <Heart className={cn(like?.liked && "fill-current text-danger")} />
                      <span className="t-data">{like?.count ?? g.likesCount}</span>
                    </Button>
                  ) : (
                    <Button asChild variant="secondary">
                      <Link href="/login?next=/explore" aria-label={`Sign in to like. ${g.likesCount} likes`}>
                        <Heart /> <span className="t-data">{g.likesCount}</span>
                      </Link>
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void navigator.clipboard?.writeText(g.prompt ?? "").then(() => {
                        setCopied(true);
                        window.setTimeout(() => setCopied(false), 1500);
                      });
                    }}
                    aria-label="Copy prompt"
                  >
                    {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Prompt"}
                  </Button>
                  {out ? (
                    <Button asChild variant="secondary">
                      <a href={out.url} download aria-label="Download">
                        <Download /> Save
                      </a>
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function ShowcaseView({ signedIn }: { signedIn: boolean }) {
  const [modality, setModality] = React.useState<Modality>("all");
  const [modelId, setModelId] = React.useState<string>("all");
  const [open, setOpen] = React.useState<GenerationDTO | null>(null);
  const sentinel = React.useRef<HTMLDivElement>(null);

  const models = useQuery({ queryKey: qk.models(), queryFn: () => api.models(), staleTime: 5 * 60_000 });
  const modelOptions = (models.data ?? [])
    .filter((m) => (modality === "all" ? m.modality === "image" || m.modality === "video" : m.modality === modality))
    .sort((a, b) => a.name.localeCompare(b.name));

  const query = { modality: modality === "all" ? undefined : modality, modelId: modelId === "all" ? undefined : modelId };
  const feed = useInfiniteQuery({
    queryKey: qk.explore(query),
    queryFn: ({ pageParam }) => api.explore({ ...query, cursor: pageParam ?? undefined, limit: 40 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = React.useMemo(() => (feed.data?.pages ?? []).flatMap((p) => p.items).filter((g) => visualOutput(g)), [feed.data]);

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = feed;
  React.useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting && hasNextPage && !isFetchingNextPage) void fetchNextPage();
    }, { rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  return (
    <div className="mx-auto w-full max-w-[1800px] px-1 pb-16 md:px-2">
      <div className="flex flex-wrap items-end justify-between gap-4 px-3 pb-5 pt-6 md:px-4 md:pt-8">
        <div>
          <h1 className="t-title text-[26px]">Showcase</h1>
          <p className="mt-1 text-sm text-muted">What people are making. Open any take to see the prompt and settings, then recreate it.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented<Modality>
            value={modality}
            onValueChange={(v) => {
              setModality(v);
              setModelId("all");
            }}
            options={[
              { value: "all", label: "All" },
              { value: "video", label: "Video" },
              { value: "image", label: "Image" },
            ]}
            aria-label="Type"
          />
          <Select value={modelId} onValueChange={setModelId}>
            <SelectTrigger className="h-10 w-[190px]" aria-label="Model">
              <SelectValue placeholder="All models" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All models</SelectItem>
              {modelOptions.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {feed.isLoading ? (
        <div className="grid grid-cols-2 gap-1 md:grid-cols-4">
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} className={cn("rounded-[6px]", i % 3 === 0 ? "aspect-[3/4]" : "aspect-video")} />
          ))}
        </div>
      ) : feed.isError ? (
        <div className="mx-3 flex flex-col items-center gap-3 rounded-2xl border border-border bg-surface px-6 py-16 text-center md:mx-4">
          <p className="text-[15px] font-semibold">The showcase didn&rsquo;t load</p>
          <p className="max-w-md text-sm text-muted">Something went wrong on our side. Your work is safe. Try again in a moment.</p>
          <Button variant="outline" size="sm" onClick={() => void feed.refetch()}>
            <RefreshCw /> Retry
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="mx-3 flex flex-col items-center gap-3 rounded-2xl border border-border bg-surface px-6 py-16 text-center md:mx-4">
          <ImageIcon className="size-6 text-subtle" strokeWidth={1.6} aria-hidden />
          <p className="text-[15px] font-semibold">{modality === "all" && modelId === "all" ? "Nothing has been published yet" : "Nothing matches these filters"}</p>
          <p className="max-w-md text-sm text-muted">
            {modality === "all" && modelId === "all"
              ? "Publish a take from your library and it appears here for everyone."
              : "Try another model or show everything."}
          </p>
          {modality === "all" && modelId === "all" ? (
            <Button asChild variant="outline" size="sm">
              <Link href={signedIn ? "/app/video" : "/signup"}>{signedIn ? "Generate a video" : "Start free"}</Link>
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setModality("all");
                setModelId("all");
              }}
            >
              Show everything
            </Button>
          )}
        </div>
      ) : (
        <Masonry items={items} getKey={(g) => g.id} ratio={ratioOf} minColumn={240} maxColumns={6} render={(g) => <ShowcaseTile g={g} onOpen={setOpen} />} />
      )}

      <div ref={sentinel} aria-hidden className="h-px" />
      {isFetchingNextPage ? (
        <p className="py-6 text-center text-sm text-subtle" role="status">
          Loading more
        </p>
      ) : null}
      {!hasNextPage && items.length > 12 ? <p className="py-8 text-center text-[13px] text-subtle">You&rsquo;ve reached the end.</p> : null}

      <DetailDialog g={open} signedIn={signedIn} onClose={() => setOpen(null)} />
    </div>
  );
}
