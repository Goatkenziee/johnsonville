"use client";
import Link from "next/link";
import { getPlan } from "@/lib/plans";
import { cn, formatCredits } from "@/lib/utils";

/** Credits left this month as a plain bar. Balances above the plan allowance read as full. */
export function CreditsMeter({ balance, plan, collapsed }: { balance: number; plan: string; collapsed?: boolean }) {
  const allowance = Math.max(getPlan(plan).creditsPerMonth, 1);
  const left = Math.max(0, Math.min(1, balance / allowance));
  const low = left < 0.15;

  if (collapsed) {
    return (
      <Link
        href="/app/billing"
        className="mx-auto flex w-11 flex-col items-center gap-1.5 rounded-md py-1.5 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`${formatCredits(balance)} credits left. Top up`}
      >
        <span className="t-data text-[12.5px] text-fg">{compact(balance)}</span>
        <span className="h-1 w-7 overflow-hidden rounded-full bg-surface-2" aria-hidden>
          <span className={cn("block h-full rounded-full", low ? "bg-warning" : "bg-fg/80")} style={{ width: `${left * 100}%` }} />
        </span>
      </Link>
    );
  }

  return (
    <div className="px-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[12.5px] text-muted">
          <span className="t-data text-[14px] text-fg">{formatCredits(balance)}</span> credits
        </p>
        <Link
          href="/app/billing"
          className="rounded-sm text-[12.5px] font-semibold text-fg underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Top up
        </Link>
      </div>
      <div
        className="mt-2 h-1 overflow-hidden rounded-full bg-surface-2"
        role="meter"
        aria-label="Credits left this month"
        aria-valuemin={0}
        aria-valuemax={allowance}
        aria-valuenow={Math.min(balance, allowance)}
      >
        <div className={cn("h-full rounded-full transition-[width] duration-500", low ? "bg-warning" : "bg-fg/80")} style={{ width: `${left * 100}%` }} />
      </div>
      <p className="mt-1.5 text-[11.5px] text-subtle">
        {low ? "Running low. " : ""}
        <span className="t-data">{formatCredits(allowance)}</span> a month on {getPlan(plan).name}
      </p>
    </div>
  );
}

export function compact(n: number): string {
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}
