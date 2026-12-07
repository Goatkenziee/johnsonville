"use client";
/** /admin: stats, jobs, users (grant credits) and platform provider keys. */
import * as React from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, RotateCcw, Search } from "lucide-react";
import { Field } from "@/components/create/fields";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, toast } from "@/components/ui";
import { QueryState } from "@/components/tools/kit";
import { Card, HealthTag, Monogram } from "@/components/integrations/parts";
import { api, ApiError, qk } from "@/lib/api/client";
import { cn, formatCredits, relativeTime } from "@/lib/utils";

const JOB_DOT: Record<string, string> = { done: "bg-success", succeeded: "bg-success", running: "bg-accent", queued: "bg-subtle", waiting: "bg-grade", failed: "bg-danger", canceled: "bg-disabled" };

export function AdminView() {
  return (
    <div className="grid gap-12">
      <h1 className="t-title text-[26px]">Admin</h1>
      <Stats />
      <Jobs />
      <Users />
      <PlatformKeys />
    </div>
  );
}

function H({ id, children, extra }: { id: string; children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h2 id={id} className="text-[17px] font-semibold">
        {children}
      </h2>
      {extra}
    </div>
  );
}

function Stats() {
  const q = useQuery({ queryKey: ["admin", "stats"], queryFn: () => api.adminStats(), refetchInterval: 15_000 });
  const s = q.data;
  const cards: Array<[string, string | number]> = s
    ? [
        ["Users", s.users],
        ["Generations, 24 hours", s.generations24h],
        ["Failed, 24 hours", s.failed24h],
        ["Active productions", s.activeProductions],
      ]
    : [];
  return (
    <section aria-labelledby="stats-h">
      <H id="stats-h">Overview</H>
      {q.isLoading ? <QueryState loading rows={1} /> : q.isError ? <QueryState error={q.error} onRetry={() => q.refetch()} /> : (
        <>
          <dl className="grid grid-cols-2 gap-1 lg:grid-cols-4">
            {cards.map(([k, v]) => (
              <Card key={k} className="p-4">
                <dt className="text-[12.5px] text-subtle">{k}</dt>
                <dd className="t-data mt-1 text-[28px] font-bold leading-none">{typeof v === "number" ? v.toLocaleString() : v}</dd>
              </Card>
            ))}
          </dl>
          {s && Object.keys(s.queue).length ? (
            <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
              {Object.entries(s.queue).map(([k, v]) => (
                <span key={k} className="inline-flex items-center gap-1.5"><span className={cn("size-2 rounded-full", JOB_DOT[k] ?? "bg-subtle")} aria-hidden />{k} <span className="t-data text-fg">{v}</span></span>
              ))}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

const STATUS_FILTERS = ["all", "queued", "running", "failed", "done"] as const;
function Jobs() {
  const qc = useQueryClient();
  const [status, setStatus] = React.useState<(typeof STATUS_FILTERS)[number]>("all");
  const q = useInfiniteQuery({
    queryKey: ["admin", "jobs", status],
    queryFn: ({ pageParam }) => api.adminJobs({ status: status === "all" ? undefined : status, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.nextCursor ?? undefined,
    refetchInterval: 10_000,
  });
  const retry = useMutation({
    mutationFn: (id: string) => api.adminRetryJob(id),
    onSuccess: () => {
      toast.success("Job requeued");
      void qc.invalidateQueries({ queryKey: ["admin", "jobs"] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't retry."),
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section aria-labelledby="jobs-h">
      <H
        id="jobs-h"
        extra={
          <div role="group" aria-label="Job status" className="flex gap-1">
            {STATUS_FILTERS.map((s) => (
              <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className={cn("h-8 rounded-full border px-3 text-[13px] font-medium capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", status === s ? "border-grade bg-[var(--daylight-soft)] text-grade" : "border-border-strong text-muted hover:text-fg")}>
                {s}
              </button>
            ))}
          </div>
        }
      >
        Jobs
      </H>
      {q.isLoading ? <QueryState loading rows={4} /> : q.isError ? <QueryState error={q.error} onRetry={() => q.refetch()} /> : rows.length === 0 ? (
        <Card className="border-dashed px-6 py-10 text-center text-sm text-muted">No jobs match.</Card>
      ) : (
        <div className="overflow-x-auto rounded-[6px] border border-border">
          <table className="w-full min-w-[720px] border-collapse text-left text-[13px]">
            <thead className="bg-surface text-xs text-subtle">
              <tr>
                {["Status", "Type", "Reference", "Tries", "Updated", ""].map((h) => (
                  <th key={h} className="px-3 py-2.5 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((j) => (
                <tr key={j.id} className="border-t border-border align-top">
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <span className="inline-flex items-center gap-2"><span className={cn("size-2 rounded-full", JOB_DOT[j.status] ?? "bg-subtle")} aria-hidden />{j.status}</span>
                    {j.error ? <span className="mt-1 block max-w-[28ch] truncate text-xs text-danger" title={j.error}>{j.error}</span> : null}
                  </td>
                  <td className="t-data px-3 py-2.5">{j.type}</td>
                  <td className="px-3 py-2.5 text-muted">{j.refType ? `${j.refType} ${j.refId?.slice(0, 10) ?? ""}` : "-"}</td>
                  <td className="t-data px-3 py-2.5">{j.attempts}/{j.maxAttempts}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted">{relativeTime(j.updatedAt)}</td>
                  <td className="px-3 py-2 text-right">
                    {j.status === "failed" ? (
                      <Button size="xs" variant="outline" disabled={retry.isPending && retry.variables === j.id} onClick={() => retry.mutate(j.id)}>
                        <RotateCcw /> Retry
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage ? <div className="mt-3 text-center"><Button size="sm" variant="ghost" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>{q.isFetchingNextPage ? "Loading" : "Load more"}</Button></div> : null}
    </section>
  );
}

function Users() {
  const [search, setSearch] = React.useState("");
  const [term, setTerm] = React.useState("");
  const [grant, setGrant] = React.useState<{ id: string; name: string } | null>(null);
  React.useEffect(() => {
    const t = setTimeout(() => setTerm(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  const q = useInfiniteQuery({
    queryKey: ["admin", "users", term],
    queryFn: ({ pageParam }) => api.adminUsers({ q: term || undefined, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section aria-labelledby="users-h">
      <H
        id="users-h"
        extra={
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or email" aria-label="Search users" className="pl-9" />
          </div>
        }
      >
        Users
      </H>
      {q.isLoading ? <QueryState loading rows={4} /> : q.isError ? <QueryState error={q.error} onRetry={() => q.refetch()} /> : rows.length === 0 ? (
        <Card className="border-dashed px-6 py-10 text-center text-sm text-muted">No users match.</Card>
      ) : (
        <div className="overflow-x-auto rounded-[6px] border border-border">
          <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
            <thead className="bg-surface text-xs text-subtle">
              <tr>
                {["User", "Plan", "Credits", "Joined", ""].map((h) => (
                  <th key={h} className={cn("px-3 py-2.5 font-medium", h === "Credits" && "text-right")}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id} className="border-t border-border">
                  <td className="px-3 py-2.5"><span className="block font-semibold">{u.name}{u.role === "admin" ? <span className="ml-2 text-xs font-normal text-grade">admin</span> : null}</span><span className="text-xs text-subtle">{u.email}</span></td>
                  <td className="px-3 py-2.5 capitalize">{u.plan}</td>
                  <td className="t-data px-3 py-2.5 text-right">{formatCredits(u.balance)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted">{relativeTime(u.createdAt)}</td>
                  <td className="px-3 py-2 text-right"><Button size="xs" variant="outline" onClick={() => setGrant({ id: u.id, name: u.name })}>Grant credits</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.hasNextPage ? <div className="mt-3 text-center"><Button size="sm" variant="ghost" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>{q.isFetchingNextPage ? "Loading" : "Load more"}</Button></div> : null}
      {grant ? <GrantDialog user={grant} onClose={() => setGrant(null)} /> : null}
    </section>
  );
}

function GrantDialog({ user, onClose }: { user: { id: string; name: string }; onClose: () => void }) {
  const qc = useQueryClient();
  const [amount, setAmount] = React.useState("100");
  const [note, setNote] = React.useState("");
  const n = Number(amount);
  const m = useMutation({
    mutationFn: () => api.adminGrantCredits(user.id, n, note.trim() || undefined),
    onSuccess: (r) => {
      toast.success(`${user.name} now has ${formatCredits(r.balance)} credits`);
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't grant credits."),
  });
  const bad = !Number.isInteger(n) || n === 0;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Grant credits to {user.name}</DialogTitle>
          <DialogDescription>Use a negative number to remove credits.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Credits" htmlFor="g-amt"><Input id="g-amt" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
          <Field label="Note" htmlFor="g-note" hint="Optional"><Input id="g-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Support goodwill" /></Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={bad || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Granting" : "Grant credits"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PlatformKeys() {
  const defs = useQuery({ queryKey: ["credentials"], queryFn: () => api.credentials(), retry: false });
  const stats = useQuery({ queryKey: ["admin", "stats"], queryFn: () => api.adminStats() });
  return (
    <section aria-labelledby="keys-h">
      <H id="keys-h">Platform provider keys</H>
      <p className="-mt-1 mb-4 max-w-[68ch] text-[13.5px] text-muted">These keys serve everyone who has no key of their own. Usage on them is billed in credits. Saved values are never shown again.</p>
      {defs.isLoading ? <QueryState loading rows={3} /> : defs.isError ? <QueryState error={defs.error} onRetry={() => defs.refetch()} /> : (
        <ul className="grid gap-2 lg:grid-cols-2">
          {defs.data!.map((d) => {
            const st = stats.data?.providers.find((p) => p.id === d.provider);
            return <li key={d.provider}><PlatformKeyCard def={d} active={st ? st.configured && st.source === "platform" : d.platformAvailable} /></li>;
          })}
        </ul>
      )}
    </section>
  );
}

function PlatformKeyCard({ def, active }: { def: Awaited<ReturnType<typeof api.credentials>>[number]; active: boolean }) {
  const qc = useQueryClient();
  const [vals, setVals] = React.useState<Record<string, string>>({});
  const missing = def.fields.some((f) => !f.optional && !vals[f.key]?.trim());
  const save = useMutation({
    mutationFn: () => api.adminSaveCredential(def.provider, Object.fromEntries(Object.entries(vals).filter(([, v]) => v.trim()))),
    onSuccess: () => {
      toast.success(`${def.label} platform key saved`);
      setVals({});
      void qc.invalidateQueries({ queryKey: ["admin", "stats"] });
      void qc.invalidateQueries({ queryKey: ["credentials"] });
      void qc.invalidateQueries({ queryKey: qk.voices });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't save."),
  });
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center gap-3">
        <Monogram name={def.label} />
        <div className="min-w-0 flex-1"><p className="text-[15px] font-semibold">{def.label}</p></div>
        <HealthTag health={active ? "connected" : "off"} label={active ? "Platform key active" : "No platform key"} />
      </div>
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (!missing) save.mutate(); }}>
        {def.fields.map((f) => (
          <div key={f.key} className="grid gap-1.5">
            <Label htmlFor={`pk-${def.provider}-${f.key}`} className="text-[12.5px] font-semibold">{f.label}</Label>
            <Input id={`pk-${def.provider}-${f.key}`} type={f.secret ? "password" : "text"} autoComplete="off" value={vals[f.key] ?? ""} onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))} placeholder={f.placeholder} />
          </div>
        ))}
        <div><Button type="submit" size="sm" variant="secondary" disabled={missing || save.isPending}>{save.isPending ? <Loader2 className="animate-spin" /> : null} Save platform key</Button></div>
      </form>
    </Card>
  );
}
