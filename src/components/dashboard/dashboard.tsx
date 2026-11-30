"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AudioLines, Clapperboard, ImageIcon, Link2, Plus, RefreshCw, UserRound, Video } from "lucide-react";
import { Button, Input, Skeleton, toast } from "@/components/ui";
import { PrintFrame } from "@/components/media/print-frame";
import { stillOf } from "@/components/marketing/media";
import { FormatCard } from "@/components/formats/format-parts";
import { normalizeUrl } from "@/components/formats/new-format";
import { STATUS_LABEL } from "@/components/director/labels";
import { ApiError, api, qk } from "@/lib/api/client";
import type { ProductionSummaryDTO } from "@/lib/api/types";
import { relativeTime } from "@/lib/utils";
import { ClipsGrid } from "./clips";
import { ProductionsHero, isActiveProduction } from "./hero";
import { ProductionMenu } from "./production-actions";

export function Dashboard({ firstName }: { firstName: string }) {
  const q = useQuery({
    queryKey: [...qk.productions, "dashboard"],
    queryFn: () => api.productions(),
    retry: false,
    refetchInterval: 20_000,
  });
  const all = q.data?.items ?? [];
  const rest = all.filter((p) => !isActiveProduction(p));

  return (
    <div className="mx-auto w-full max-w-[1480px] px-4 pb-16 pt-5 md:px-6 md:pt-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="t-title text-[24px] leading-tight md:text-[26px]">Welcome back, {firstName}</h1>
          <p className="mt-1 text-sm text-muted">Your productions, your clips, and the fastest way to start something new.</p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="secondary">
            <Link href="/app/formats">Make videos like this</Link>
          </Button>
          <Button asChild variant="primary">
            <Link href="/app/director/new">
              <Plus /> New production
            </Link>
          </Button>
        </div>
      </div>

      {q.isError ? (
        <div className="mb-3 flex items-center justify-between gap-4 rounded-[6px] border border-border bg-surface px-4 py-3">
          <p className="text-[13px] text-muted">Your productions did not load. Everything else on this page still works.</p>
          <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
            <RefreshCw /> Retry
          </Button>
        </div>
      ) : null}

      <ProductionsHero productions={all} loading={q.isLoading} />

      <QuickCreate />
      <ContinueRow items={rest} loading={q.isLoading} />
      <ClipsGrid />
      <FormatsTeaser />
    </div>
  );
}

const QUICK = [
  { href: "/app/video", label: "Video", icon: Video },
  { href: "/app/image", label: "Image", icon: ImageIcon },
  { href: "/app/voices", label: "Voice and music", icon: AudioLines },
  { href: "/app/characters", label: "Character", icon: UserRound },
  { href: "/app/director/new", label: "Film with the Director", icon: Clapperboard },
];

function QuickCreate() {
  return (
    <nav aria-label="Create" className="mt-3 grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-5">
      {QUICK.map((it) => (
        <Link
          key={it.href}
          href={it.href}
          className="flex h-11 items-center gap-2.5 rounded-[6px] border border-border bg-surface px-3.5 text-[13.5px] font-medium outline-none transition-colors hover:border-border-strong hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <it.icon className="size-4 text-muted" strokeWidth={1.7} aria-hidden /> {it.label}
        </Link>
      ))}
    </nav>
  );
}

function ContinueRow({ items, loading }: { items: ProductionSummaryDTO[]; loading: boolean }) {
  if (!loading && items.length === 0) return null;
  const shown = items.slice(0, 8);
  return (
    <section className="mt-10" aria-label="Continue">
      <div className="mb-3 flex items-end justify-between gap-4">
        <h2 className="text-[15px] font-semibold">Continue</h2>
        <Link href="/app/director" className="rounded-sm text-[13px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          All productions
        </Link>
      </div>
      {loading ? (
        <div className="grid grid-cols-2 gap-1 md:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="aspect-video rounded-[6px]" />
          ))}
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-1 md:grid-cols-4">
          {shown.map((p) => (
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
  const st = STATUS_LABEL[p.status];
  const still = stillOf(p.cover);
  return (
    <div className="group relative">
      <Link href={`/app/director/${p.id}`} className="block overflow-hidden rounded-[6px] border border-border bg-surface outline-none transition-colors hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring">
        <PrintFrame state={still ? "printed" : "queued"} imageSrc={still} videoSrc={p.cover?.kind === "video" ? p.cover.url : null} aspect="16 / 9" label={still ? undefined : "No picture yet"} alt="" />
        <div className="px-3 py-2.5">
          <p className="truncate text-[13.5px] font-semibold">{p.title}</p>
          <p className="truncate text-[12.5px] text-muted">
            {p.pendingApproval ? "Needs your approval" : st.label}
            {p.publishedEpisodes > 0 ? `, ${p.publishedEpisodes} ${p.publishedEpisodes === 1 ? "episode" : "episodes"} aired` : ""}
            <span className="text-subtle"> {relativeTime(p.updatedAt)}</span>
          </p>
        </div>
      </Link>
      <div className="absolute right-1.5 top-1.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
        <ProductionMenu p={p} tone="overlay" />
      </div>
    </div>
  );
}

function FormatsTeaser() {
  const router = useRouter();
  const qc = useQueryClient();
  const [url, setUrl] = React.useState("");
  const q = useQuery({ queryKey: qk.formats, queryFn: () => api.formats(), staleTime: 60_000, retry: false });
  const clean = normalizeUrl(url);

  const learn = useMutation({
    mutationFn: () => api.createFormat({ url: clean! }),
    onSuccess: (f) => {
      void qc.invalidateQueries({ queryKey: qk.formats });
      router.push(`/app/formats/${encodeURIComponent(f.id)}`);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not start the analysis."),
  });

  const formats = (q.data?.items ?? []).filter((f) => f.status === "ready").slice(0, 3);

  return (
    <section className="mt-10 grid gap-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" aria-label="Make videos like this">
      <div className="flex flex-col justify-between gap-6 rounded-[6px] border border-border bg-surface p-5">
        <div>
          <h2 className="t-title text-[24px] leading-[1.05]">Make videos like this</h2>
          <p className="mt-2 max-w-[44ch] text-[13.5px] text-muted">Paste a story video you like. The Director learns how it is built and keeps producing new episodes in the same format.</p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (clean) learn.mutate();
            else router.push("/app/formats");
          }}
          className="space-y-2"
        >
          <div className="relative">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste a YouTube or TikTok link" aria-label="Reference video link" className="pl-9" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Link href="/app/formats" className="rounded-sm text-[13px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Upload a clip or browse starters
            </Link>
            <Button type="submit" variant="secondary" loading={learn.isPending} disabled={url.trim().length > 0 && !clean}>
              Learn this format
            </Button>
          </div>
        </form>
      </div>
      {q.isLoading ? (
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-[220px] rounded-[6px]" />
          ))}
        </div>
      ) : formats.length === 0 ? (
        <div className="grid place-items-center rounded-[6px] border border-dashed border-border-strong p-6 text-center text-[13.5px] text-muted">
          Starter formats are not available right now. Paste a link to learn your own.
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-1 sm:grid-cols-3">
          {formats.map((f) => (
            <li key={f.id}>
              <FormatCard f={f} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
