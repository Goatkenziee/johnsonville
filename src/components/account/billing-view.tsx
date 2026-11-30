"use client";
/** /app/billing: plan + balance, packs, plans, usage ledger. */
import * as React from "react";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { Button, Skeleton, toast } from "@/components/ui";
import { PageFrame, QueryState } from "@/components/tools/kit";
import { Card } from "@/components/integrations/parts";
import { api, ApiError, qk } from "@/lib/api/client";
import type { BillingDTO } from "@/lib/api/types";
import { PACKS, PLANS, formatPrice, getPlan } from "@/lib/plans";
import { cn, formatCredits, relativeTime } from "@/lib/utils";

export function BillingView() {
  const q = useQuery({ queryKey: qk.billing, queryFn: () => api.billing(), retry: false });
  const me = useQuery({ queryKey: qk.me, queryFn: api.me, staleTime: 30_000 });
  const data: Pick<BillingDTO, "plans" | "packs" | "stripeEnabled"> & { wallet: BillingDTO["wallet"] } = q.data ?? {
    wallet: { balance: me.data?.wallet.balance ?? 0, plan: me.data?.wallet.plan ?? "free", planRenewsAt: null },
    plans: PLANS,
    packs: PACKS,
    stripeEnabled: false,
  };
  const [pending, setPending] = React.useState<string | null>(null);
  const checkout = useMutation({
    mutationFn: (body: { packId: string } | { planId: string }) => api.checkout(body),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (e) => {
      setPending(null);
      toast.error(e instanceof ApiError && e.status === 400 ? "Billing isn't configured on this server." : e instanceof ApiError ? e.message : "Couldn't start checkout. Try again.");
    },
  });
  const buy = (id: string, body: { packId: string } | { planId: string }) => {
    setPending(id);
    checkout.mutate(body);
  };
  const plan = getPlan(data.wallet.plan);
  const allowance = Math.max(plan.creditsPerMonth, 1);
  const pct = Math.max(0, Math.min(100, (data.wallet.balance / allowance) * 100));
  const loading = q.isLoading && me.isLoading;

  return (
    <PageFrame title="Billing" lede="Credits pay for generations on platform keys. Offline previews and generations on your own provider keys are free." width="max-w-5xl">
      <Card className="mb-10 grid gap-5 p-5 sm:grid-cols-[1fr_auto] sm:items-end">
        {loading ? (
          <Skeleton className="h-20 w-full" />
        ) : (
          <div className="min-w-0">
            <p className="text-[13px] text-muted">
              {plan.name} plan{data.wallet.planRenewsAt ? ` · renews ${new Date(data.wallet.planRenewsAt).toLocaleDateString()}` : ""}
            </p>
            <p className="t-data mt-1 text-[40px] font-bold leading-none">{formatCredits(data.wallet.balance)}<span className="ml-2 text-[15px] font-medium text-muted">credits</span></p>
            <div className="mt-4 h-1.5 max-w-md overflow-hidden rounded-full bg-surface-2" role="meter" aria-label="Credits left against your monthly allowance" aria-valuemin={0} aria-valuemax={allowance} aria-valuenow={Math.min(data.wallet.balance, allowance)}>
              <div className={cn("h-full", pct < 15 ? "bg-danger" : "bg-grade")} style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-subtle">{pct < 15 ? "Running low. Top up to keep generating." : `${Math.round(pct)}% of your ${formatCredits(plan.creditsPerMonth)} monthly credits`}</p>
          </div>
        )}
        <Button variant="primary" onClick={() => document.getElementById("packs")?.scrollIntoView({ behavior: "smooth" })}>
          Top up credits
        </Button>
      </Card>
      {q.isError ? <div className="mb-6"><QueryState error={q.error} onRetry={() => q.refetch()} /></div> : null}
      {!data.stripeEnabled && !q.isLoading ? <p className="mb-6 rounded-[6px] border border-border bg-surface px-4 py-3 text-[13.5px] text-muted">Billing isn&apos;t configured on this server, so checkout is unavailable. Everything else works.</p> : null}

      <section id="packs" aria-labelledby="packs-h" className="mb-10 scroll-mt-6">
        <h2 id="packs-h" className="mb-3 text-[16px] font-semibold">Credit packs</h2>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {data.packs.map((p) => (
            <li key={p.id}>
              <Card className="flex h-full flex-col gap-3 p-4">
                <div>
                  <p className="text-[14px] font-semibold">{p.name}</p>
                  <p className="t-data mt-1 text-[24px] font-bold">{formatCredits(p.credits)}</p>
                  {p.bonusPercent ? <p className="text-xs text-success">Includes {p.bonusPercent}% bonus</p> : <p className="text-xs text-subtle">credits</p>}
                </div>
                <Button className="mt-auto" variant="secondary" disabled={pending === p.id} onClick={() => buy(p.id, { packId: p.id })}>
                  {pending === p.id ? <Loader2 className="animate-spin" /> : null} Buy for {formatPrice(p.priceUsd)}
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="plans-h" className="mb-10">
        <h2 id="plans-h" className="mb-3 text-[16px] font-semibold">Plans</h2>
        <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
          {data.plans.map((p) => {
            const current = p.id === data.wallet.plan;
            return (
              <li key={p.id}>
                <Card className={cn("flex h-full flex-col gap-3 p-4", current && "border-grade")}>
                  <div>
                    <p className="flex items-center gap-2 text-[14px] font-semibold">{p.name}{current ? <span className="text-xs font-medium text-grade">Current</span> : null}</p>
                    <p className="t-data mt-1 text-[24px] font-bold">{p.priceMonthlyUsd ? formatPrice(p.priceMonthlyUsd) : "Free"}{p.priceMonthlyUsd ? <span className="text-[13px] font-medium text-muted"> /month</span> : null}</p>
                    <p className="text-xs text-subtle">{formatCredits(p.creditsPerMonth)} credits a month</p>
                  </div>
                  <ul className="grid gap-1.5 text-[12.5px] text-muted">
                    {p.features.slice(0, 4).map((f) => (
                      <li key={f} className="flex gap-2"><Check className="mt-0.5 size-3.5 shrink-0 text-subtle" aria-hidden />{f}</li>
                    ))}
                  </ul>
                  <Button className="mt-auto" variant={current ? "ghost" : "outline"} disabled={current || p.id === "free" || pending === p.id} onClick={() => buy(p.id, { planId: p.id })}>
                    {current ? "Your plan" : p.id === "free" ? "Free forever" : pending === p.id ? "Opening checkout" : `Choose ${p.name}`}
                  </Button>
                </Card>
              </li>
            );
          })}
        </ul>
      </section>
      <Usage />
    </PageFrame>
  );
}

function Usage() {
  const sentinel = React.useRef<HTMLDivElement>(null);
  const q = useInfiniteQuery({
    queryKey: qk.credits,
    queryFn: ({ pageParam }) => api.creditTransactions(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  React.useEffect(() => {
    const el = sentinel.current;
    if (!el || !q.hasNextPage) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && !q.isFetchingNextPage && void q.fetchNextPage(), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [q]);
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section aria-labelledby="usage-h">
      <h2 id="usage-h" className="mb-3 text-[16px] font-semibold">Usage</h2>
      {q.isLoading ? (
        <QueryState loading rows={4} />
      ) : q.isError ? (
        <QueryState error={q.error} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <Card className="border-dashed px-6 py-10 text-center text-sm text-muted">No credit activity yet. Generations on platform keys will appear here.</Card>
      ) : (
        <div className="overflow-x-auto rounded-[6px] border border-border">
          <table className="w-full min-w-[560px] border-collapse text-left text-[13.5px]">
            <thead className="bg-surface text-xs text-subtle">
              <tr>
                <th className="px-4 py-2.5 font-medium">When</th>
                <th className="px-4 py-2.5 font-medium">What</th>
                <th className="px-4 py-2.5 text-right font-medium">Credits</th>
                <th className="px-4 py-2.5 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="whitespace-nowrap px-4 py-2.5 text-muted">{relativeTime(r.createdAt)}</td>
                  <td className="px-4 py-2.5">{r.note || r.reason.replace(/_/g, " ")}</td>
                  <td className={cn("t-data px-4 py-2.5 text-right font-semibold", r.delta > 0 ? "text-success" : "text-fg")}>{r.delta > 0 ? "+" : ""}{formatCredits(r.delta)}</td>
                  <td className="t-data px-4 py-2.5 text-right text-muted">{formatCredits(r.balanceAfter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div ref={sentinel} aria-hidden className="h-px" />
      {q.isFetchingNextPage ? <p className="py-4 text-center text-sm text-subtle">Loading more</p> : null}
    </section>
  );
}
