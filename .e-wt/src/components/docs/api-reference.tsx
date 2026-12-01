"use client";
/** API reference rendered from GET /api/v1/openapi (paths, methods, summaries). */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui";
import { api } from "@/lib/api/client";
import { cn } from "@/lib/utils";

const METHOD_TONE: Record<string, string> = { get: "text-success", post: "text-accent", put: "text-grade", patch: "text-grade", delete: "text-danger" };

export function ApiReference() {
  const q = useQuery({ queryKey: ["openapi"], queryFn: () => api.openapi(), retry: false, staleTime: 10 * 60_000 });
  const [filter, setFilter] = React.useState("");
  const rows = React.useMemo(() => {
    const out: Array<{ path: string; method: string; summary: string; tag: string }> = [];
    for (const [path, ops] of Object.entries(q.data?.paths ?? {})) {
      for (const [method, op] of Object.entries(ops)) {
        if (!["get", "post", "put", "patch", "delete"].includes(method)) continue;
        out.push({ path, method, summary: op.summary ?? op.description ?? "", tag: op.tags?.[0] ?? path.split("/")[1] ?? "api" });
      }
    }
    return out;
  }, [q.data]);
  const shown = rows.filter((r) => !filter || `${r.method} ${r.path} ${r.summary}`.toLowerCase().includes(filter.toLowerCase()));
  const tags = [...new Set(shown.map((r) => r.tag))];

  if (q.isLoading) return <p className="text-sm text-muted">Loading the reference</p>;
  if (q.isError || rows.length === 0) {
    return (
      <p className="rounded-[6px] border border-border bg-surface px-4 py-3 text-[14px] text-muted">
        The live reference isn&apos;t available right now. You can fetch it directly at <code className="t-data">GET /api/v1/openapi</code>.
      </p>
    );
  }
  return (
    <div className="grid gap-5">
      <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter endpoints" aria-label="Filter endpoints" className="max-w-xs" />
      {tags.length === 0 ? <p className="text-sm text-muted">No endpoints match.</p> : null}
      {tags.map((t) => (
        <div key={t}>
          <h4 className="mb-2 text-[13px] font-semibold capitalize text-muted">{t}</h4>
          <ul className="grid gap-px overflow-hidden rounded-[6px] border border-border bg-border">
            {shown.filter((r) => r.tag === t).map((r) => (
              <li key={`${r.method}${r.path}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 bg-surface px-3 py-2.5">
                <span className={cn("t-data w-14 shrink-0 text-[12px] font-bold uppercase", METHOD_TONE[r.method])}>{r.method}</span>
                <code className="t-data text-[13px] text-fg">{r.path}</code>
                <span className="basis-full text-[13px] text-muted sm:ml-auto sm:basis-auto">{r.summary}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
