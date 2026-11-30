"use client";
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Copy, ExternalLink, Pause, Pencil, Play, Share2, Square } from "lucide-react";
import { api, ApiError, qk } from "@/lib/api/client";
import type { EpisodeDTO, ProductionStateDTO } from "@/lib/api/types";
import { ChannelPlayer } from "@/components/player/channel-player";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Segmented,
  Skeleton,
  Switch,
  Tooltip,
  toast,
} from "@/components/ui";
import { cn, formatCredits, formatDuration } from "@/lib/utils";
import { BiblePanel } from "./bible-panel";
import { DirectorChat } from "./director-chat";
import { ShotBoard } from "./shot-board";
import { TimelineStrip } from "./timeline-strip";
import { ErrorBlock } from "./productions-list";
import { APPROVAL_LABEL, EPISODE_STATUS_LABEL, RUNNING, STATUS_LABEL, TONE_DOT, TONE_TEXT, cssAspect, onAirEpisode, reelState, type ReelState } from "./labels";

type Panel = "watch" | "shots" | "story" | "director";

export function Studio({ id }: { id: string }) {
  const q = useQuery({
    queryKey: qk.production(id),
    queryFn: () => api.production(id),
    // Live events invalidate this query; the interval is a safety net while work is running.
    refetchInterval: (query) => {
      const s = query.state.data;
      return s && (RUNNING.has(s.production.status) || s.stream.live) ? 8000 : false;
    },
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });

  if (q.isPending) return <StudioSkeleton />;
  if (q.isError || !q.data) {
    const notFound = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        {notFound ? (
          <div className="flex flex-col items-center gap-3 text-center">
            <h1 className="t-title text-[22px]">This production does not exist</h1>
            <p className="text-sm text-muted">It may have been deleted, or it belongs to another account.</p>
            <Button variant="primary" asChild>
              <Link href="/app/director">Back to productions</Link>
            </Button>
          </div>
        ) : (
          <ErrorBlock error={q.error} onRetry={() => void q.refetch()} what="this production" />
        )}
      </div>
    );
  }
  return <StudioView state={q.data} />;
}

function StudioSkeleton() {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-4 border-b border-border px-4 py-3">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="ml-auto h-8 w-40" />
      </div>
      <div className="grid flex-1 gap-px lg:grid-cols-[300px_1fr_340px]">
        <Skeleton className="hidden rounded-none lg:block" />
        <Skeleton className="m-4 aspect-video rounded-[6px]" />
        <Skeleton className="hidden rounded-none lg:block" />
      </div>
    </div>
  );
}

function StudioView({ state }: { state: ProductionStateDTO }) {
  const { production: p, episodes, isOwner } = state;
  const [panel, setPanel] = React.useState<Panel>("watch");
  const [selectedEp, setSelectedEp] = React.useState<string | null>(null);
  const [replayEp, setReplayEp] = React.useState<string | null>(null);
  const [selectedShot, setSelectedShot] = React.useState<string | null>(null);

  const onAir = onAirEpisode(episodes);
  // Default to the episode being made, else the latest one.
  const working = [...episodes].reverse().find((e) => e.status !== "published" && e.status !== "failed");
  const currentEp = episodes.find((e) => e.id === selectedEp) ?? working ?? episodes[episodes.length - 1] ?? null;
  const replay = episodes.find((e) => e.id === replayEp) ?? null;
  const shownEp = replay ?? onAir;
  const fallback = shownEp?.render?.url ?? null;
  const live = !replay && state.stream.live;

  return (
    <div className="flex min-h-full flex-col lg:h-full lg:overflow-hidden">
      <StudioHeader state={state} />

      <div className="border-b border-border px-3 py-2 lg:hidden">
        <Segmented<Panel>
          aria-label="Studio panels"
          value={panel}
          onValueChange={setPanel}
          className="w-full"
          options={[
            { value: "watch", label: "Watch" },
            { value: "shots", label: "Shots" },
            { value: "story", label: "Story" },
            { value: "director", label: "Director" },
          ]}
        />
      </div>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[300px_minmax(0,1fr)_340px]">
        <aside className={cn("min-h-0 overflow-y-auto border-border lg:block lg:border-r", panel === "story" ? "block" : "hidden")} aria-label="Story bible">
          <BiblePanel state={state} />
        </aside>

        <div className={cn("min-h-0 min-w-0 flex-col overflow-y-auto lg:flex", panel === "watch" || panel === "shots" ? "flex" : "hidden")}>
          <div className={cn(panel === "shots" ? "hidden lg:block" : "block")}>
            <ChannelPlayer
              playlistUrl={replay ? null : state.stream.playlistUrl}
              live={live}
              fallbackSrc={fallback}
              poster={shownEp?.poster?.url ?? p.cover?.posterUrl ?? p.cover?.thumbnailUrl ?? null}
              aspect={cssAspect(p.aspectRatio)}
              maxHeight="56vh"
              label={shownEp ? `Episode ${shownEp.index + 1}${shownEp.title ? `: ${shownEp.title}` : ""}` : p.title}
              empty={
                p.status === "planning" || p.status === "casting" || p.status === "draft"
                  ? "The Director is still preparing the story. The first episode airs here when it is ready."
                  : "The first episode airs here when it is ready."
              }
              topRight={
                replay ? (
                  <button type="button" onClick={() => setReplayEp(null)} className="rounded-[4px] border border-border-strong px-2 py-0.5 text-[11.5px] font-semibold text-fg hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    Back to channel
                  </button>
                ) : null
              }
            />
            <EpisodeRail episodes={episodes} onAirId={onAir?.id ?? null} selectedId={currentEp?.id ?? null} onSelect={(e) => {
              setSelectedEp(e.id);
              if (e.status === "published" && e.render) {
                setReplayEp(e.id === onAir?.id && state.stream.live ? null : e.id);
              }
            }} />
          </div>
          {p.pendingApproval && isOwner ? <ApprovalBanner state={state} /> : null}
          <ShotBoard state={state} episode={currentEp} selectedShotId={selectedShot} onSelect={setSelectedShot} />
        </div>

        <aside className={cn("min-h-0 border-border lg:block lg:border-l", panel === "director" ? "block h-[70dvh]" : "hidden", "lg:h-auto")} aria-label="Director chat">
          <DirectorChat state={state} />
        </aside>
      </div>

      <div className={cn("flex-none", panel === "shots" || panel === "watch" ? "block" : "hidden", "lg:block")}>
        <TimelineStrip episode={currentEp} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------- header

function StudioHeader({ state }: { state: ProductionStateDTO }) {
  const { production: p, isOwner } = state;
  const qc = useQueryClient();
  const status = STATUS_LABEL[p.status];
  const [stopOpen, setStopOpen] = React.useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.production(p.id) });
  const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : "That did not work. Try again.");

  const pause = useMutation({ mutationFn: () => api.pauseProduction(p.id), onSuccess: () => { toast.success("Pausing after this shot"); refresh(); }, onError: fail });
  const resume = useMutation({ mutationFn: () => api.resumeProduction(p.id), onSuccess: () => { toast.success("Resumed"); refresh(); }, onError: fail });
  const stop = useMutation({ mutationFn: () => api.stopProduction(p.id), onSuccess: () => { toast.success("Production stopped"); setStopOpen(false); refresh(); }, onError: fail });

  const budget = p.budgetCredits;
  const pct = budget ? Math.min(1, p.spentCredits / budget) : null;
  const canPause = RUNNING.has(p.status);
  const canResume = p.status === "paused" || p.status === "awaiting_approval" ? p.status === "paused" : false;
  const ended = p.status === "stopped" || p.status === "completed" || p.status === "failed";

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-3 py-2.5 md:px-4">
      <Button variant="ghost" size="icon-sm" asChild aria-label="All productions">
        <Link href="/app/director">
          <ArrowLeft />
        </Link>
      </Button>
      <div className="min-w-0 flex-1 basis-56">
        <TitleEditor id={p.id} title={p.title} editable={isOwner} onSaved={refresh} />
        <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted">
          <span className={cn("size-1.5 flex-none rounded-full", TONE_DOT[status.tone], status.tone === "run" && "animate-pulse motion-reduce:animate-none")} aria-hidden />
          <span className={cn("flex-none font-medium", TONE_TEXT[status.tone])}>{status.label}</span>
          <span className="truncate">
            {p.mode === "one_shot" ? "One film" : p.mode === "series" ? "Series" : "Endless channel"}
            {p.mode !== "one_shot" ? `, ${p.publishedEpisodes} aired` : ""}
            {p.statusMessage ? `. ${p.statusMessage}` : ""}
          </span>
        </div>
      </div>

      <div className="hidden min-w-[190px] text-xs text-muted md:block" title={pct !== null ? `${Math.round(pct * 100)}% of the budget cap used` : "No budget cap"}>
        <div className="flex justify-between">
          <span>Credits used</span>
          <span className="t-data text-fg">
            {formatCredits(p.spentCredits)}
            {budget ? <span className="text-muted"> of {formatCredits(budget)}</span> : <span className="text-muted"> (no cap)</span>}
          </span>
        </div>
        <div className="mt-1 h-[3px] bg-fg/10">
          <div className={cn("h-full", pct !== null && pct >= 0.9 ? "bg-danger" : "bg-fg/70")} style={{ width: `${(pct ?? 0) * 100}%` }} />
        </div>
      </div>

      <div className="flex items-center gap-2">
        <SharePopover state={state} onChanged={refresh} />
        {isOwner ? (
          <>
            {canResume ? (
              <Button variant="primary" size="sm" onClick={() => resume.mutate()} loading={resume.isPending}>
                <Play /> Resume
              </Button>
            ) : (
              <Tooltip content={!canPause ? (ended ? "This production has ended" : "Nothing is being shot right now") : null}>
                <span>
                  <Button variant="outline" size="sm" onClick={() => pause.mutate()} loading={pause.isPending} disabled={!canPause}>
                    <Pause /> <span className="hidden sm:inline">Pause after this shot</span>
                    <span className="sm:hidden">Pause</span>
                  </Button>
                </span>
              </Tooltip>
            )}
            <Button variant="outline" size="sm" className="border-danger/60 text-danger hover:bg-danger/10" disabled={ended} onClick={() => setStopOpen(true)}>
              <Square /> Stop
            </Button>
          </>
        ) : null}
      </div>

      <Dialog open={stopOpen} onOpenChange={setStopOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Stop this production?</DialogTitle>
            <DialogDescription>
              The Director stops after the take in progress. Shots already printed and episodes already aired stay. You cannot restart a stopped production, but you can start a new one from the same idea.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setStopOpen(false)}>
              Keep going
            </Button>
            <Button variant="danger" loading={stop.isPending} onClick={() => stop.mutate()}>
              Stop production
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </header>
  );
}

function TitleEditor({ id, title, editable, onSaved }: { id: string; title: string; editable: boolean; onSaved: () => void }) {
  const [editing, setEditing] = React.useState(false);
  const [value, setValue] = React.useState(title);
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => setValue(title), [title]);
  React.useEffect(() => {
    if (editing) ref.current?.select();
  }, [editing]);
  const save = useMutation({
    mutationFn: (t: string) => api.updateProduction(id, { title: t }),
    onSuccess: () => {
      setEditing(false);
      onSaved();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not rename."),
  });
  const commit = () => {
    const t = value.trim();
    if (!t || t === title) {
      setValue(title);
      setEditing(false);
      return;
    }
    save.mutate(t);
  };
  if (editing)
    return (
      <Input
        ref={ref}
        aria-label="Production title"
        value={value}
        maxLength={200}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setValue(title);
            setEditing(false);
          }
        }}
        className="h-8 max-w-md text-[17px] font-semibold"
      />
    );
  return editable ? (
    <button type="button" onClick={() => setEditing(true)} className="group flex max-w-full items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Rename ${title}`}>
      <h1 className="t-title truncate text-[18px] leading-tight text-fg">{title}</h1>
      <Pencil className="size-3.5 flex-none text-subtle opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
    </button>
  ) : (
    <h1 className="t-title truncate text-[18px] leading-tight text-fg">{title}</h1>
  );
}

export function useCopy() {
  const [copied, setCopied] = React.useState<string | null>(null);
  const copy = React.useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1600);
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
    }
  }, []);
  return { copied, copy };
}

export function embedSnippet(origin: string, key: string, title: string): string {
  return `<iframe src="${origin}/embed/${key}" title="${title.replace(/"/g, "&quot;")}" width="960" height="540" style="border:0;max-width:100%" allow="autoplay; fullscreen" allowfullscreen></iframe>`;
}

function SharePopover({ state, onChanged }: { state: ProductionStateDTO; onChanged: () => void }) {
  const { production: p, isOwner } = state;
  const { copied, copy } = useCopy();
  const key = p.publicSlug ?? p.id;
  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => setOrigin(window.location.origin), []);
  const toggle = useMutation({
    mutationFn: (isPublic: boolean) => api.updateProduction(p.id, { isPublic }),
    onSuccess: (_d, isPublic) => {
      toast.success(isPublic ? "Public. Anyone with the link can watch." : "Now private");
      onChanged();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not change sharing."),
  });
  const url = `${origin}/watch/${key}`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          <Share2 /> Share
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-fg">Public channel</div>
            <div className="text-xs text-muted">Anyone with the link can watch, signed in or not.</div>
          </div>
          <Switch checked={p.isPublic} disabled={!isOwner || toggle.isPending} onCheckedChange={(v) => toggle.mutate(v)} aria-label="Public channel" />
        </div>
        {p.isPublic ? (
          <div className="space-y-2">
            <CopyRow label="Watch link" value={url} copied={copied === "url"} onCopy={() => void copy("url", url)} />
            <CopyRow label="Embed" value={embedSnippet(origin, key, p.title)} copied={copied === "embed"} onCopy={() => void copy("embed", embedSnippet(origin, key, p.title))} multiline />
            <Button variant="ghost" size="xs" asChild className="-ml-2">
              <Link href={`/watch/${key}`} target="_blank">
                <ExternalLink /> Open the watch page
              </Link>
            </Button>
          </div>
        ) : (
          <p className="text-xs text-subtle">Turn this on to get a watch link and an embed code for your site.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function CopyRow({ label, value, copied, onCopy, multiline }: { label: string; value: string; copied: boolean; onCopy: () => void; multiline?: boolean }) {
  return (
    <div>
      <div className="mb-1 text-xs text-muted">{label}</div>
      <div className="flex items-start gap-1.5">
        <code className={cn("block min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-[11.5px] text-muted", multiline ? "line-clamp-3 break-all" : "truncate")}>{value}</code>
        <Button variant="secondary" size="icon-sm" onClick={onCopy} aria-label={`Copy ${label.toLowerCase()}`}>
          {copied ? <Check className="text-success" /> : <Copy />}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------- episodes

const REEL_TEXT: Record<ReelState, string> = { aired: "Aired", on_air: "On air", shooting: "Shooting", writing: "Writing", failed: "Failed" };

function EpisodeRail({ episodes, onAirId, selectedId, onSelect }: { episodes: EpisodeDTO[]; onAirId: string | null; selectedId: string | null; onSelect: (e: EpisodeDTO) => void }) {
  if (!episodes.length) return null;
  // Show the most recent handful; older ones scroll.
  return (
    <div className="flex overflow-x-auto border-b border-border" role="listbox" aria-label="Episodes">
      {episodes.map((e) => {
        const st = reelState(e, onAirId);
        const sel = e.id === selectedId;
        return (
          <button
            key={e.id}
            role="option"
            aria-selected={sel}
            type="button"
            onClick={() => onSelect(e)}
            className={cn(
              "flex min-w-[180px] flex-1 flex-col gap-0.5 border-r border-border px-3.5 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              sel ? "bg-surface shadow-[inset_0_-2px_0_var(--color-grade)]" : "hover:bg-surface/60",
            )}
          >
            <span className="truncate text-[13px] font-medium text-fg">
              Ep {e.index + 1}
              {e.title ? `: ${e.title}` : ""}
            </span>
            <span className={cn("flex items-center gap-1.5 text-xs", st === "on_air" ? "text-tally" : st === "shooting" ? "text-accent" : st === "failed" ? "text-danger" : "text-muted")}>
              {st === "on_air" ? <span className="tally-dot is-live size-1.5" aria-hidden /> : null}
              {REEL_TEXT[st]}
              {st === "shooting" ? `, ${EPISODE_STATUS_LABEL[e.status].toLowerCase()}` : e.durationMs ? `, ${formatDuration(e.durationMs)}` : ""}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------- approval

function ApprovalBanner({ state }: { state: ProductionStateDTO }) {
  const { production: p } = state;
  const qc = useQueryClient();
  const kind = p.pendingApproval!;
  const copy = APPROVAL_LABEL[kind];
  const approve = useMutation({
    mutationFn: () => api.approveCheckpoint(p.id, kind),
    onSuccess: () => {
      toast.success("Approved");
      void qc.invalidateQueries({ queryKey: qk.production(p.id) });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not approve."),
  });
  const summary =
    kind === "bible"
      ? state.bible
        ? `${state.bible.characters.length} characters, ${state.bible.locations.length} places. ${state.bible.logline}`
        : null
      : kind === "storyboard"
        ? `${state.shots.filter((s) => s.keyframe).length} of ${state.shots.length} keyframes ready on the shot board.`
        : `${state.episodes.filter((e) => e.status === "editing" || e.status === "rendering").length || 1} episode ready to publish. Check the cut below.`;
  return (
    <div role="region" aria-label="Approval needed" className="m-4 rounded-[6px] border border-grade/50 bg-grade/[0.06] p-4">
      <div className="text-[15px] font-semibold text-fg">{copy.title}</div>
      <p className="mt-1 text-[13px] leading-relaxed text-muted">{copy.body}</p>
      {summary ? <p className="mt-1.5 text-[13px] leading-relaxed text-fg/80">{summary}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => approve.mutate()} loading={approve.isPending}>
          Approve
        </Button>
        <p className="self-center text-xs text-subtle">Want changes first? Tell the Director in the chat, then approve.</p>
      </div>
    </div>
  );
}
