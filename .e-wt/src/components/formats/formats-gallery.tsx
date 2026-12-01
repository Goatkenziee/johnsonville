"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Button, Segmented } from "@/components/ui";
import { stillOf } from "@/components/marketing/media";
import { api, qk } from "@/lib/api/client";
import { CardSkeletons, FormatCard } from "./format-parts";
import { NewFormatPanel } from "./new-format";

type Scope = "all" | "mine" | "starter";

export function FormatsGallery() {
  const [scope, setScope] = React.useState<Scope>("all");
  const formats = useQuery({
    queryKey: qk.formats,
    queryFn: () => api.formats(),
    refetchInterval: (q) => (q.state.data?.items.some((f) => f.status === "analyzing") ? 3000 : false),
  });
  // Real media: covers of productions already made with each format.
  const productions = useQuery({
    queryKey: [...qk.productions, "formats-covers"],
    queryFn: async () => {
      try {
        return (await api.productions()).items;
      } catch {
        return [];
      }
    },
    staleTime: 30_000,
  });
  const covers = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const p of productions.data ?? []) {
      const still = stillOf(p.cover);
      if (p.formatId && still && !m.has(p.formatId)) m.set(p.formatId, still);
    }
    return m;
  }, [productions.data]);

  const items = formats.data?.items ?? [];
  const mine = items.filter((f) => !f.builtin && f.isOwner);
  const others = items.filter((f) => !f.builtin && !f.isOwner);
  const starter = items.filter((f) => f.builtin);

  return (
    <div className="mx-auto w-full max-w-[1480px] px-4 pb-16 pt-6 md:px-6 md:pt-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="t-title text-[26px] leading-tight">Formats</h1>
          <p className="mt-1 text-sm text-muted">A format is a repeatable way of telling stories. Learn one from any video, then produce episodes in it.</p>
        </div>
        <Segmented<Scope>
          size="sm"
          aria-label="Show"
          value={scope}
          onValueChange={setScope}
          options={[
            { value: "all", label: "All" },
            { value: "mine", label: "Yours" },
            { value: "starter", label: "Starter" },
          ]}
        />
      </div>

      <NewFormatPanel />

      {formats.isLoading ? (
        <div className="mt-8 grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <CardSkeletons n={8} />
        </div>
      ) : formats.isError ? (
        <div className="mt-8 flex items-center justify-between gap-4 rounded-[6px] border border-border bg-surface p-5">
          <p className="text-sm text-muted">Your formats did not load. The starter formats and your learned ones will show here once the connection is back.</p>
          <Button variant="outline" size="sm" onClick={() => void formats.refetch()}>
            <RefreshCw /> Retry
          </Button>
        </div>
      ) : (
        <>
          {scope !== "starter" ? (
            <Section title="Your formats" count={mine.length}>
              {mine.length === 0 ? (
                <p className="rounded-[6px] border border-dashed border-border-strong px-4 py-8 text-center text-[13.5px] text-muted">
                  Nothing learned yet. Paste a link above, or open a starter format and save it as your own.
                </p>
              ) : (
                <Grid>
                  {mine.map((f) => (
                    <li key={f.id}>
                      <FormatCard f={f} media={covers.get(f.id)} />
                    </li>
                  ))}
                </Grid>
              )}
            </Section>
          ) : null}
          {scope === "all" && others.length > 0 ? (
            <Section title="Shared with you" count={others.length}>
              <Grid>
                {others.map((f) => (
                  <li key={f.id}>
                    <FormatCard f={f} media={covers.get(f.id)} />
                  </li>
                ))}
              </Grid>
            </Section>
          ) : null}
          {scope !== "mine" ? (
            <Section title="Starter formats" count={starter.length}>
              {starter.length === 0 ? (
                <p className="text-[13.5px] text-muted">The starter library is not available right now.</p>
              ) : (
                <Grid>
                  {starter.map((f) => (
                    <li key={f.id}>
                      <FormatCard f={f} media={covers.get(f.id)} />
                    </li>
                  ))}
                </Grid>
              )}
            </Section>
          ) : null}
        </>
      )}
    </div>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="mt-9" aria-label={title}>
      <h2 className="mb-3 text-[15px] font-semibold">
        {title} <span className="t-data ml-1 text-[13px] font-normal text-subtle">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{children}</ul>;
}
