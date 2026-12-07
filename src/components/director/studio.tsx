"use client";
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BookOpen, ExternalLink, MessageSquare, Palette, Pause, Pencil, Play, Scissors, Share2, Square } from "lucide-react";
import { api, ApiError, qk } from "@/lib/api/client";
import type { EpisodeDTO, ProductionStateDTO } from "@/lib/api/types";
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Skeleton,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  toast,
} from "@/components/ui";
import { cn, formatCredits } from "@/lib/utils";
import { CopyRow, embedSnippet, useCopy, useOrigin } from "@/components/player/share-bits";
import { StylePicker, styleName, useStyles } from "@/components/styles/style-picker";
import { BiblePanel } from "./bible-panel";
import { DirectorChat } from "./director-chat";
import { EpisodeBars } from "./episode-bars";
import { ShotBoard } from "./shot-board";
import { Stage } from "./stage";
import { ErrorBlock } from "./productions-list";
import { APPROVAL_LABEL, MODE_LABEL, RUNNING, STATUS_LABEL, TONE_DOT, TONE_TEXT } from "./labels";

export function Studio({ id }: { id: string }) {
  const q = useQuery({
    queryKey: qk.production(id),
    queryFn: () => api.production(id),
    // Live events invalidate this query; the interval is a safety net while work is running.
    refetchInterval: (query) => {
      const s = query.state.data;
      return s && (RUNNING.has(s.production.status) || s.stream.live) ? 6000 : false;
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
      <div className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-3 p-4">
          <Skeleton className="aspect-video w-full rounded-[6px]" />
          <Skeleton className="h-10 w-full" />
        </div>
        <Skeleton className="hidden rounded-none lg:block" />
      </div>
    </div>
  );
}

function StudioView({ state }: { state: ProductionStateDTO }) {
  const { production: p, episodes, isOwner } = state;
  const [pickedEp, setPickedEp] = React.useState<string | null>(null);
  const [chatOpen, setChatOpen] = React.useState(false);

  const sorted = React.useMemo(() => [...episodes].sort((a, b) => a.index - b.index), [episodes]);
  const building = [...sorted].reverse().find((e) => e.status !== "published" && e.status !== "failed" && e.status !== "planned");
  const latest = sorted[sorted.length - 1] ?? null;
  const lastAired = [...sorted].reverse().find((e) => e.status === "published") ?? null;
  // Follow the episode being made until the viewer picks one.
  const auto = building ?? latest;
  const shown = sorted.find((e) => e.id === pickedEp) ?? auto;
  const lastMsg = [...state.messages].reverse().find((m) => m.role === "director" && m.kind !== "status");

  return (
    <div className="flex min-h-full flex-col lg:h-full lg:overflow-hidden">
      <StudioHeader state={state} shown={shown} />

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_400px]">
        <section className="flex min-h-0 min-w-0 flex-col" aria-label="Stage">
          {p.pendingApproval && isOwner ? <ApprovalBanner state={state} /> : null}
          <Stage state={state} episode={shown} onWatchAired={building && shown?.id === building.id && lastAired ? () => setPickedEp(lastAired.id) : null} />
          <EpisodeBars state={state} selectedId={shown?.id ?? null} onSelect={(e: EpisodeDTO) => setPickedEp(e.id)} />
        </section>

        <aside className="hidden min-h-0 border-l border-border lg:block" aria-label="Director chat">
          <DirectorChat state={state} />
        </aside>
      </div>

      <div className="sticky bottom-0 z-20 border-t border-border bg-background p-2 lg:hidden">
        <button
          type="button"
          onClick={() => setChatOpen(true)}
          className="flex w-full items-center gap-3 rounded-[8px] border border-border bg-surface px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <MessageSquare className="size-4 flex-none text-muted" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-fg">Talk to the Director</span>
            <span className="block truncate text-xs text-muted">{lastMsg?.content ?? "Change the music, scenes, style or model"}</span>
          </span>
        </button>
      </div>
      <Sheet open={chatOpen} onOpenChange={setChatOpen}>
        <SheetContent side="bottom" className="h-[88dvh] max-h-[88dvh] gap-0 p-0">
          <SheetTitle className="sr-only">Director chat</SheetTitle>
          <SheetDescription className="sr-only">Talk to the Director to change the production.</SheetDescription>
          <DirectorChat state={state} className="rounded-t-2xl" />
        </SheetContent>
      </Sheet>
    </div>
  );
}

// ---------------------------------------------------------------------------------------- header

function StudioHeader({ state, shown }: { state: ProductionStateDTO; shown: EpisodeDTO | null }) {
  const { production: p, isOwner } = state;
  const qc = useQueryClient();
  const status = STATUS_LABEL[p.status];
  const [stopOpen, setStopOpen] = React.useState(false);
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.production(p.id) });
  const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : "That did not work. Try again.");

  const pause = useMutation({ mutationFn: () => api.pauseProduction(p.id), onSuccess: () => { toast.success("Pausing after this shot"); refresh(); }, onError: fail });
  const resume = useMutation({ mutationFn: () => api.resumeProduction(p.id), onSuccess: () => { toast.success("Resumed"); refresh(); }, onError: fail });
  const stop = useMutation({ mutationFn: () => api.stopProduction(p.id), onSuccess: () => { toast.success("Production stopped"); setStopOpen(false); refresh(); }, onError: fail });

  const budget = p.budgetCredits;
  const pct = budget ? Math.min(1, p.spentCredits / budget) : null;
  const canPause = RUNNING.has(p.status);
  const canResume = p.status === "paused";
  const ended = p.status === "stopped" || p.status === "completed" || p.status === "failed";
  const timelineId = shown?.timelineId ?? null;

  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2 md:px-4">
      <Button variant="ghost" size="icon-sm" asChild aria-label="All productions">
        <Link href="/app/director">
          <ArrowLeft />
        </Link>
      </Button>
      <div className="min-w-0 flex-1 basis-48">
        <TitleEditor id={p.id} title={p.title} editable={isOwner} onSaved={refresh} />
        <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted">
          <span className={cn("size-1.5 flex-none rounded-full", TONE_DOT[status.tone], status.tone === "run" && "animate-pulse motion-reduce:animate-none")} aria-hidden />
          <span className={cn("flex-none font-medium", TONE_TEXT[status.tone])}>{status.label}</span>
          <span className="truncate">
            {MODE_LABEL[p.mode]}
            {p.mode !== "one_shot" ? `, ${p.publishedEpisodes} aired` : ""}
            {p.statusMessage ? `. ${p.statusMessage}` : ""}
          </span>
        </div>
      </div>

      <div className="hidden min-w-[150px] text-xs text-muted xl:block" title={pct !== null ? `${Math.round(pct * 100)}% of the budget cap used` : "No budget cap"}>
        <div className="flex justify-between gap-3">
          <span>Credits</span>
          <span className="t-data text-fg">
            {formatCredits(p.spentCredits)}
            <span className="text-muted">{budget ? ` / ${formatCredits(budget)}` : " (no cap)"}</span>
          </span>
        </div>
        <div className="mt-1 h-[3px] overflow-hidden rounded-full bg-fg/10">
          <div className={cn("h-full", pct !== null && pct >= 0.9 ? "bg-danger" : "bg-fg/70")} style={{ width: `${(pct ?? 0) * 100}%` }} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <StyleMenu state={state} onChanged={refresh} />
        <Tooltip content="Story bible and shot board">
          <Button variant="outline" size="sm" aria-label="Story and shots" onClick={() => setDetailsOpen(true)}>
            <BookOpen /> <span className="hidden sm:inline">Story</span>
          </Button>
        </Tooltip>
        <Tooltip content={timelineId ? "Edit this episode's timeline" : "The timeline exists once the episode is edited"}>
          <span>
            {timelineId ? (
              <Button variant="outline" size="sm" asChild>
                <Link href={`/app/edit/${timelineId}`} aria-label="Open in editor">
                  <Scissors /> <span className="hidden sm:inline">Open in editor</span>
                </Link>
              </Button>
            ) : (
              <Button variant="outline" size="sm" disabled>
                <Scissors /> <span className="hidden sm:inline">Open in editor</span>
              </Button>
            )}
          </span>
        </Tooltip>
        <SharePopover state={state} onChanged={refresh} />
        {/* Pause and Stop only mean something while the production can still run. */}
        {isOwner && !ended ? (
          <>
            {canResume ? (
              <Button variant="primary" size="sm" aria-label="Resume" onClick={() => resume.mutate()} loading={resume.isPending}>
                <Play /> <span className="hidden sm:inline">Resume</span>
              </Button>
            ) : (
              <Tooltip content={canPause ? "Pause after the shot in progress" : "Nothing is being made right now"}>
                <span>
                  <Button variant="outline" size="sm" aria-label="Pause" onClick={() => pause.mutate()} loading={pause.isPending} disabled={!canPause}>
                    <Pause /> <span className="hidden sm:inline">Pause</span>
                  </Button>
                </span>
              </Tooltip>
            )}
            <Button variant="outline" size="sm" aria-label="Stop" className="border-danger/60 text-danger hover:bg-danger/10" onClick={() => setStopOpen(true)}>
              <Square /> <span className="hidden sm:inline">Stop</span>
            </Button>
          </>
        ) : null}
      </div>

      <Dialog open={stopOpen} onOpenChange={setStopOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Stop this production?</DialogTitle>
            <DialogDescription>
              The Director stops after the shot in progress. Shots already made and episodes already aired stay. A stopped production cannot restart, but you can start a new one from the same idea.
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

      <Sheet open={detailsOpen} onOpenChange={setDetailsOpen}>
        <SheetContent side="left" className="w-[min(96vw,560px)] gap-0 p-0">
          <SheetTitle className="sr-only">Story and shots</SheetTitle>
          <SheetDescription className="sr-only">The story bible, cast and the shot board for the selected episode.</SheetDescription>
          <Tabs defaultValue="story" className="flex min-h-0 flex-1 flex-col">
            <TabsList className="mx-4 mt-4 self-start">
              <TabsTrigger value="story">Story</TabsTrigger>
              <TabsTrigger value="shots">Shots</TabsTrigger>
            </TabsList>
            <TabsContent value="story" className="min-h-0 flex-1 overflow-y-auto">
              <BiblePanel state={state} />
            </TabsContent>
            <TabsContent value="shots" className="min-h-0 flex-1 overflow-y-auto">
              <ShotBoard state={state} episode={shown} selectedShotId={null} onSelect={() => {}} />
            </TabsContent>
          </Tabs>
        </SheetContent>
      </Sheet>
    </header>
  );
}

function StyleMenu({ state, onChanged }: { state: ProductionStateDTO; onChanged: () => void }) {
  const { production: p, isOwner } = state;
  const styles = useStyles();
  const current = p.settings.styleId ?? null;
  const set = useMutation({
    mutationFn: (styleId: string) => api.updateProduction(p.id, { settings: { styleId } }),
    onSuccess: () => {
      toast.success("Style changed. It applies from the next episode.");
      onChanged();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not change the style."),
  });
  return (
    <Popover>
      <Tooltip content={isOwner ? "Style for the next episodes" : "Only the owner can change the style"}>
        <span>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" aria-label="Style" disabled={!isOwner} loading={set.isPending}>
              <Palette /> <span className="hidden max-w-[12ch] truncate sm:inline">{styleName(styles.data, current)?.split(" — ")[0] ?? p.style ?? "Style"}</span>
            </Button>
          </PopoverTrigger>
        </span>
      </Tooltip>
      <PopoverContent align="end" className="max-h-[70dvh] w-[min(94vw,560px)] overflow-y-auto p-3">
        <p className="mb-2 text-xs text-muted">Pick a look for new episodes. Shots already made keep theirs.</p>
        <StylePicker compact value={current} onChange={(id) => id && id !== current && set.mutate(id)} />
      </PopoverContent>
    </Popover>
  );
}

function TitleEditor({ id, title, editable, onSaved }: { id: string; title: string; editable: boolean; onSaved: () => void }) {
  const [editing, setEditing] = React.useState(false);
  const [value, setValue] = React.useState(title);
  const ref = React.useRef<HTMLInputElement>(null);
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
    <button type="button" onClick={() => { setValue(title); setEditing(true); }} className="group flex max-w-full items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Rename ${title}`}>
      <h1 className="t-title truncate text-[18px] leading-tight text-fg">{title}</h1>
      <Pencil className="size-3.5 flex-none text-subtle opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
    </button>
  ) : (
    <h1 className="t-title truncate text-[18px] leading-tight text-fg">{title}</h1>
  );
}

function SharePopover({ state, onChanged }: { state: ProductionStateDTO; onChanged: () => void }) {
  const { production: p, isOwner } = state;
  const { copied, copy } = useCopy();
  const key = p.publicSlug ?? p.id;
  const origin = useOrigin();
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
        <Button variant="outline" size="sm" aria-label="Share">
          <Share2 /> <span className="hidden sm:inline">Share</span>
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
