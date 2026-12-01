"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Clapperboard, ImageIcon, Plus, RefreshCw, Video } from "lucide-react";
import { Button, Skeleton } from "@/components/ui";
import { PrintFrame, printStateFor } from "@/components/media/print-frame";
import { visualOutput, stillOf } from "@/components/marketing/media";
import { api, qk } from "@/lib/api/client";
import type { GenerationDTO, ProductionSummaryDTO } from "@/lib/api/types";
import { cn, formatDuration, relativeTime } from "@/lib/utils";
import { STUDIO_ITEMS, RUNNING_PRODUCTION } from "./nav";
import { useProductionsSafe } from "./use-shell-data";

const STATUS_WORDS: Record<string, string> = {
  draft: "Draft",
  planning: "Writing",
  casting: "Casting",
  producing: "Generating shots",
  editing: "Editing",
  publishing: "Publishing",
  paused: "Paused",
  awaiting_approval: "Needs your approval",
  completed: "Finished",
  stopped: "Stopped",
  failed: "Failed",
};

function toolFor(g: GenerationDTO): string {
  const m = g.outputs[0]?.kind ?? (g.kind.includes("image") ? "image" : "video");
  if (m === "audio") return "/app/voices";
  return m === "image" ? "/app/image" : "/app/video";
}

function SectionHead({ title, href, linkLabel }: { title: string; href?: string; linkLabel?: string }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-4">
      <h2 className="text-[15px] font-semibold text-fg">{title}</h2>
      {href ? (
        <Link href={href} className="inline-flex items-center gap-1 rounded-sm text-[13px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {linkLabel} <ArrowUpRight className="size-3.5" aria-hidden />
        </Link>
      ) : null}
    </div>
  );
}

export function HomeView({ firstName }: { firstName: string }) {
  return (
    <div className="mx-auto w-full max-w-[1480px] px-4 pb-16 pt-6 md:px-6 md:pt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="t-title text-[26px] leading-tight">Welcome back, {firstName}</h1>
          <p className="mt-1 text-sm text-muted">Pick up a production, open a tool, or look through your latest takes.</p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="secondary" size="md" className="hidden sm:inline-flex">
            <Link href="/app/video">
              <Video /> Generate video
            </Link>
          </Button>
          <Button asChild variant="primary" size="md">
            <Link href="/app/director/new">
              <Plus /> New production
            </Link>
          </Button>
        </div>
      </div>

      <ContinueSection />
      <ToolsSection />
      <RecentSection />
      <TemplatesSection />
    </div>
  );
}

function ContinueSection() {
  const q = useProductionsSafe();
  const all = q.data ?? [];
  const running = all.filter((p) => RUNNING_PRODUCTION.has(p.status) || p.pendingApproval || p.streamStatus === "live");
  const list = (running.length ? running : all).slice(0, 4);

  return (
    <section className="mt-9" aria-label="Productions">
      <SectionHead title={running.length ? "Continue" : "Productions"} href="/app/director" linkLabel="All productions" />
      {q.isLoading ? (
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="aspect-video rounded-2xl" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-border bg-surface p-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <Clapperboard className="mt-0.5 size-5 flex-none text-subtle" strokeWidth={1.6} aria-hidden />
            <div>
              <p className="text-sm font-semibold">No productions yet</p>
              <p className="mt-0.5 max-w-[56ch] text-[13px] text-muted">
                Describe a film in one line. The Director writes it, casts it, generates every shot and edits the episode. You approve the budget first.
              </p>
            </div>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/app/director/new">Start a production</Link>
          </Button>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 xl:grid-cols-4">
          {list.map((p) => (
            <li key={p.id}>
              <ProductionCard p={p} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ProductionCard({ p }: { p: ProductionSummaryDTO }) {
  const live = RUNNING_PRODUCTION.has(p.status);
  const still = stillOf(p.cover);
  const progress = p.episodeCount ? Math.min(0.98, (p.publishedEpisodes + 0.5) / p.episodeCount) : 0.4;
  return (
    <Link
      href={`/app/director/${p.id}`}
      className="group block overflow-hidden rounded-2xl border border-border bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <PrintFrame
        state={live ? (still ? "developing" : "queued") : still ? "printed" : "queued"}
        progress={progress}
        imageSrc={still}
        aspect="16 / 9"
        label={p.streamStatus === "live" ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="tally-dot is-live" aria-hidden /> On air
          </span>
        ) : live ? (
          STATUS_WORDS[p.status] ?? p.status
        ) : undefined}
      />
      <div className="flex items-center justify-between gap-3 px-3 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-[13.5px] font-semibold">{p.title}</p>
          <p className="truncate text-xs text-muted">
            {p.pendingApproval ? "Needs your approval" : STATUS_WORDS[p.status] ?? p.status}
            {p.episodeCount > 1 ? (
              <>
                {", episode "}
                <span className="t-data">{Math.max(1, p.currentEpisode)}</span> of <span className="t-data">{p.episodeCount}</span>
              </>
            ) : null}
          </p>
        </div>
        <span className="t-data flex-none text-xs text-subtle">{relativeTime(p.updatedAt)}</span>
      </div>
    </Link>
  );
}

function ToolsSection() {
  const tools = [{ href: "/app/director/new", label: "Director", icon: Clapperboard, hint: "One line in, an edited film out" }, ...STUDIO_ITEMS];
  return (
    <section className="mt-10" aria-label="Tools">
      <SectionHead title="Tools" />
      <ul className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-5">
        {tools.map((t) => {
          const Icon = t.icon;
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                className="group flex h-full min-h-[92px] flex-col justify-between gap-3 rounded-2xl border border-border bg-surface p-3.5 transition-colors hover:border-border-strong hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Icon className="size-[18px] text-muted transition-colors group-hover:text-fg" strokeWidth={1.6} aria-hidden />
                <span>
                  <span className="block text-[13.5px] font-semibold">{t.label}</span>
                  {t.hint ? <span className="mt-0.5 block text-xs leading-snug text-subtle">{t.hint}</span> : null}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function RecentSection() {
  const q = useQuery({
    queryKey: qk.generations({ home: true }),
    queryFn: () => api.listGenerations({ limit: 18, excludeProductions: true }),
  });
  const items = (q.data?.items ?? []).filter((g) => g.kind !== "speech-to-text");

  return (
    <section className="mt-10" aria-label="Recent takes">
      <SectionHead title="Recent takes" href="/app/library" linkLabel="Library" />
      {q.isLoading ? (
        <div className="grid grid-cols-2 gap-1 md:grid-cols-4 xl:grid-cols-6">
          {Array.from({ length: 12 }, (_, i) => (
            <Skeleton key={i} className="aspect-video rounded-2xl" />
          ))}
        </div>
      ) : q.isError ? (
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-surface p-5">
          <p className="text-sm text-muted">Your recent takes didn&rsquo;t load. Check your connection and try again.</p>
          <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
            <RefreshCw /> Retry
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="grid grid-cols-2 gap-1 md:grid-cols-4">
          <Link
            href="/app/video"
            className="flex aspect-video flex-col items-center justify-center gap-2 rounded-2xl border border-border bg-surface text-sm text-muted hover:border-border-strong hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Video className="size-5" strokeWidth={1.6} aria-hidden /> Generate a video
          </Link>
          <Link
            href="/app/image"
            className="flex aspect-video flex-col items-center justify-center gap-2 rounded-2xl border border-border bg-surface text-sm text-muted hover:border-border-strong hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ImageIcon className="size-5" strokeWidth={1.6} aria-hidden /> Generate an image
          </Link>
          <p className="col-span-2 self-center px-2 text-[13px] text-subtle md:col-span-2">
            Nothing here yet. Everything you generate lands in this row and in your library.
          </p>
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-1 md:grid-cols-4 xl:grid-cols-6">
          {items.map((g) => (
            <li key={g.id}>
              <TakeTile g={g} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TakeTile({ g }: { g: GenerationDTO }) {
  const out = visualOutput(g);
  const state = printStateFor(g.status);
  const audio = g.outputs[0]?.kind === "audio";
  return (
    <Link
      href={toolFor(g)}
      className="group block overflow-hidden rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={`${g.modelName}: ${g.prompt ?? "untitled"}. ${state === "printed" ? "Done" : state === "ng" ? "Failed" : "In progress"}`}
    >
      {audio ? (
        <div className="flex aspect-video flex-col justify-between bg-surface p-3">
          <span className="text-xs text-subtle">Audio</span>
          <span className="line-clamp-2 text-[13px] text-muted">{g.prompt}</span>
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
        />
      )}
      <span className={cn("mt-1.5 block truncate px-0.5 text-xs text-subtle group-hover:text-muted")}>{g.modelName}</span>
    </Link>
  );
}

function TemplatesSection() {
  const q = useQuery({ queryKey: qk.presets(), queryFn: () => api.presets(), staleTime: 5 * 60_000 });
  const apps = (q.data?.apps ?? []).slice(0, 8);
  if (q.isError || (!q.isLoading && apps.length === 0)) return null;
  return (
    <section className="mt-10" aria-label="Templates">
      <SectionHead title="Templates" href="/app/templates" linkLabel="All templates" />
      {q.isLoading ? (
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-[84px] rounded-2xl" />
          ))}
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-4">
          {apps.map((a) => (
            <li key={a.slug}>
              <Link
                href={`/app/templates/${a.slug}`}
                className="block h-full rounded-2xl border border-border p-3.5 transition-colors hover:border-border-strong hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[13.5px] font-semibold">{a.name}</span>
                  <span className="flex-none text-[11.5px] capitalize text-subtle">{a.category}</span>
                </span>
                <span className="mt-1 line-clamp-2 block text-xs leading-snug text-muted">{a.description}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
