"use client";
import Link from "next/link";
import { useMemo } from "react";
import { Popover, PopoverContent, PopoverTrigger, Skeleton } from "@/components/ui";
import { useMe } from "@/hooks/use-me";
import { estimateCredits, listModels } from "@/lib/models";
import { getPlan } from "@/lib/plans";
import { formatCredits } from "@/lib/utils";

/** A few concrete things the balance buys, from the live catalog. */
function useCreditExamples() {
  return useMemo(() => {
    const models = listModels();
    const rows: Array<{ label: string; credits: number }> = [];
    const video = models.filter((m) => m.modality === "video" && m.kinds.includes("text-to-video")).sort((a, b) => b.quality - a.quality)[0];
    const image = models.filter((m) => m.modality === "image" && m.kinds.includes("text-to-image")).sort((a, b) => b.quality - a.quality)[0];
    const audio = models.find((m) => m.kinds.includes("text-to-speech"));
    if (video) rows.push({ label: `5 s of ${video.name} at 1080p`, credits: estimateCredits(video, "text-to-video", { durationSec: 5, resolution: "1080p" }) });
    if (image) rows.push({ label: `One still in ${image.name}`, credits: estimateCredits(image, "text-to-image", { numOutputs: 1 }) });
    if (audio) rows.push({ label: `A short line of speech in ${audio.name}`, credits: estimateCredits(audio, "text-to-speech", { text: "x".repeat(200) }) });
    return rows;
  }, []);
}

export function CreditsPill({ compact }: { compact?: boolean }) {
  const { data: me, isLoading, isError } = useMe();
  const examples = useCreditExamples();
  if (isLoading) return <Skeleton className="h-[34px] w-24" />;
  if (isError || !me) return null;
  const { balance, plan } = me.wallet;
  const p = getPlan(plan);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-[34px] items-center gap-[7px] rounded-md border border-border-strong px-[11px] text-[13px] font-[560] hover:bg-surface"
          aria-label={`${formatCredits(balance)} credits left. Show credits`}
        >
          <span className="t-data text-sm">{formatCredits(balance)}</span>
          {compact ? null : <span className="font-[450] text-subtle">credits</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,320px)] p-0">
        <div className="border-b border-border px-4 py-3.5">
          <p className="text-xs text-subtle">Balance</p>
          <p className="mt-0.5 flex items-baseline gap-2">
            <span className="t-data text-[28px] leading-none">{formatCredits(balance)}</span>
            <span className="text-sm text-muted">credits</span>
          </p>
          <p className="mt-2 text-[13px] text-muted">
            {p.name} plan, <span className="t-data">{formatCredits(p.creditsPerMonth)}</span> credits a month
          </p>
        </div>
        {examples.length ? (
          <div className="px-4 py-3">
            <p className="text-xs font-semibold text-muted">What credits make</p>
            <dl className="mt-2 grid gap-1.5 text-[13px]">
              {examples.map((e) => (
                <div key={e.label} className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted">{e.label}</dt>
                  <dd className="t-data shrink-0 text-fg">{formatCredits(e.credits)}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs text-subtle">Takes that fail our check are not billed. Your own keys and offline previews cost nothing.</p>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-3">
          <Link href="/pricing" className="text-[13px] text-muted hover:text-fg">
            Compare plans
          </Link>
          <Link
            href="/app/billing"
            className="inline-flex h-8 items-center rounded-md border border-input-border px-3 text-[13px] font-semibold hover:bg-surface-2"
          >
            Top up
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
