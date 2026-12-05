"use client";
import * as React from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, CircleDashed, KeyRound, RefreshCw } from "lucide-react";
import { Button, Skeleton } from "@/components/ui";
import { api, qk } from "@/lib/api/client";
import type { ReadinessDTO, ReadinessStepDTO } from "@/lib/api/types";
import { cn, formatCredits } from "@/lib/utils";

export type ReadinessMode = "film" | "series" | "short";

const STATUS: Record<ReadinessStepDTO["status"], { label: string; dot: string; text: string }> = {
  ready: { label: "Ready", dot: "bg-success", text: "text-success" },
  offline: { label: "Offline preview", dot: "bg-grade", text: "text-grade" },
  missing: { label: "Missing key", dot: "bg-danger", text: "text-danger" },
};

function minutesLabel(m: number) {
  if (m < 1) return "under a minute";
  if (m < 90) return `about ${Math.round(m)} min`;
  const h = m / 60;
  return `about ${h >= 10 ? Math.round(h) : h.toFixed(1)} h`;
}

/**
 * Every production step with the model that will run it, its status, and where to fix it.
 * Used on the format page and the new-production page.
 */
export function ReadinessPanel({
  mode,
  minutes,
  formatId,
  qualityTier,
  music,
  dialogue,
  className,
  onData,
}: {
  mode: ReadinessMode;
  minutes: number;
  formatId?: string | null;
  qualityTier?: "draft" | "standard" | "premium";
  /** false when the production is made without a score / without spoken dialogue. */
  music?: boolean;
  dialogue?: boolean;
  className?: string;
  /**
   * Lets the parent show the estimate / a hint on its primary button. `pending` is true until the
   * first answer (or error) arrives; after that, changing the inputs keeps the last answer until
   * the new one is in (`stale` meanwhile), so numbers update in place instead of blinking.
   */
  onData?: (d: ReadinessDTO | null, pending: boolean, stale: boolean) => void;
}) {
  const params = React.useMemo(
    () => ({
      mode,
      // A 15 s film is 0.25 min: keep that precision so short films are priced as short.
      minutes: Math.max(0.25, Math.round(minutes * 1000) / 1000),
      ...(formatId ? { formatId } : {}),
      ...(qualityTier ? { qualityTier } : {}),
      ...(music === false ? { music: false } : {}),
      ...(dialogue === false ? { dialogue: false } : {}),
    }),
    [mode, minutes, formatId, qualityTier, music, dialogue],
  );
  const q = useQuery({
    queryKey: qk.readiness(params),
    queryFn: () => api.readiness(params),
    staleTime: 20_000,
    retry: false,
    placeholderData: keepPreviousData,
  });
  const data = q.data;
  const pending = q.isPending;
  const stale = q.isPlaceholderData;

  React.useEffect(() => {
    onData?.(data ?? null, pending, stale);
  }, [data, pending, stale, onData]);

  return (
    <section className={cn("rounded-[6px] border border-border bg-surface", className)} aria-label="Production readiness">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-b border-border px-4 py-3">
        <div>
          <h3 className="text-[14px] font-semibold">What will run this</h3>
          <p className="mt-0.5 text-[12.5px] text-muted">The model behind every step, and what to add so nothing falls back to an offline preview.</p>
        </div>
        {data ? (
          <dl className={cn("flex gap-5 text-right transition-opacity", stale && "opacity-50")} aria-busy={stale}>
            <div>
              <dt className="text-[11.5px] text-subtle">Estimated cost</dt>
              <dd className="t-data text-[15px] font-semibold">{formatCredits(data.estimate.credits)} credits</dd>
            </div>
            <div>
              <dt className="text-[11.5px] text-subtle">Estimated time</dt>
              <dd className="t-data text-[15px] font-semibold">{minutesLabel(data.estimate.minutes)}</dd>
            </div>
          </dl>
        ) : null}
      </header>

      {q.isLoading ? (
        <ul className="divide-y divide-border" aria-busy>
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="flex items-center gap-3 px-4 py-3">
              <Skeleton className="h-4 w-24 rounded-[3px]" />
              <Skeleton className="h-4 flex-1 rounded-[3px]" />
            </li>
          ))}
        </ul>
      ) : q.isError || !data ? (
        <div className="flex items-center justify-between gap-4 px-4 py-4">
          <p className="text-[13px] text-muted">
            The readiness check is not available right now. You can still start; the Director picks the best model it can reach for each step.
          </p>
          <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
            <RefreshCw /> Retry
          </Button>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {data.steps.map((s) => (
              <StepRow key={s.key} s={s} />
            ))}
          </ul>
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
            <p className="flex items-center gap-2 text-[13px]">
              {data.summary.missing + data.summary.offline === 0 ? (
                <>
                  <Check className="size-4 text-success" aria-hidden /> Every step has a real model. Full-length films will run on real providers.
                </>
              ) : (
                <>
                  <AlertTriangle className="size-4 text-grade" aria-hidden />
                  <span>
                    <span className="t-data">{data.summary.ready}</span> ready, <span className="t-data">{data.summary.offline}</span> offline preview,{" "}
                    <span className="t-data">{data.summary.missing}</span> missing. Offline steps produce placeholder media you can replace later.
                  </span>
                </>
              )}
            </p>
            {data.summary.missing + data.summary.offline > 0 ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/app/integrations#providers">
                  <KeyRound /> Add keys in Integrations
                </Link>
              </Button>
            ) : null}
          </footer>
        </>
      )}
    </section>
  );
}

function StepRow({ s }: { s: ReadinessStepDTO }) {
  const st = STATUS[s.status];
  return (
    <li className={cn("grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 sm:grid-cols-[8.5rem_1fr_auto_auto]", !s.required && "opacity-55")}>
      <div className="flex items-center gap-2 text-[13.5px] font-medium">
        {s.status === "ready" ? <Check className="size-4 text-success" aria-hidden /> : <CircleDashed className={cn("size-4", st.text)} aria-hidden />}
        {s.label}
        {!s.required ? <span className="text-[11.5px] font-normal text-subtle">not used</span> : null}
      </div>
      <div className="col-span-2 min-w-0 sm:col-span-1">
        {s.model ? (
          <p className="truncate text-[13px]">
            {s.model.name} <span className="text-subtle">{s.model.provider}</span>
          </p>
        ) : (
          <p className="text-[13px] text-subtle">No model available</p>
        )}
        <p className="truncate text-[12px] text-muted" title={s.why}>
          {s.why}
        </p>
      </div>
      <span className={cn("order-2 inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium sm:order-none", st.text)}>
        <span className={cn("size-1.5 rounded-full", st.dot)} aria-hidden />
        {st.label}
      </span>
      <div className="order-3 sm:order-none sm:w-[7.5rem] sm:text-right">
        {s.fixHref && s.status !== "ready" && s.required ? (
          <Button asChild variant="ghost" size="xs">
            <Link href={s.fixHref}>{s.status === "missing" ? "Add a key" : "Connect a provider"}</Link>
          </Button>
        ) : null}
      </div>
    </li>
  );
}
