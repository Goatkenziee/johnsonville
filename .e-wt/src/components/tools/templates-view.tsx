"use client";
/**
 * /app/templates (gallery) and /app/templates/[slug] (runner).
 * Templates are one-click apps: upload what they ask for, fill a couple of fields, press the button.
 */
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, AudioLines, ImageIcon, LayoutTemplate, Search, Sparkles, Video, type LucideIcon } from "lucide-react";
import { Field } from "@/components/create/fields";
import { Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Skeleton } from "@/components/ui";
import { api, ApiError, qk, type AppTemplateDTO } from "@/lib/api/client";
import { TASK_MODALITY, type InputRole } from "@/lib/types/generation";
import { APPS, renderAppPrompt } from "@/lib/presets/apps";
import { cn } from "@/lib/utils";
import { AssetSlot } from "./asset-slot";
import { ModelRow, Notice, PageFrame, QueryState, ToolGenerateButton, ToolLayout, newBatchKey, useCreateGenerations, useKindModels } from "./kit";
import { ToolResults } from "./results";
import type { AssetDTO } from "@/lib/api/types";

function useApps() {
  return useQuery({ queryKey: qk.presets("apps"), queryFn: () => api.presets(), staleTime: 5 * 60_000, select: (d): AppTemplateDTO[] => (d.apps.length ? d.apps : (APPS as AppTemplateDTO[])), retry: 1 });
}

const KIND_ICON: Record<string, LucideIcon> = { image: ImageIcon, video: Video, audio: AudioLines };
function iconFor(t: AppTemplateDTO): LucideIcon {
  return KIND_ICON[TASK_MODALITY[t.kind]] ?? Sparkles;
}

export function TemplatesGallery() {
  const q = useApps();
  const [search, setSearch] = React.useState("");
  const [cat, setCat] = React.useState<string | null>(null);
  const apps = React.useMemo(() => q.data ?? [], [q.data]);
  const cats = React.useMemo(() => [...new Set(apps.map((a) => a.category))], [apps]);
  const shown = apps.filter((a) => (!cat || a.category === cat) && (!search || `${a.name} ${a.description}`.toLowerCase().includes(search.toLowerCase())));
  const grouped = cats.map((c) => [c, shown.filter((a) => a.category === c)] as const).filter(([, l]) => l.length);

  return (
    <PageFrame title="Templates" lede="Ready-made apps for common jobs. Add your photo or clip, change a few words, and get a finished result." width="max-w-6xl">
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search templates" aria-label="Search templates" className="pl-9" />
        </div>
        <div className="flex max-w-full gap-1 overflow-x-auto" role="group" aria-label="Category">
          {[null, ...cats].map((c) => (
            <button key={c ?? "all"} type="button" aria-pressed={cat === c} onClick={() => setCat(c)} className={cn("h-8 shrink-0 rounded-full border px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", cat === c ? "border-grade bg-[var(--daylight-soft)] text-grade" : "border-border-strong text-muted hover:text-fg")}>
              {c ?? "All"}
            </button>
          ))}
        </div>
      </div>
      {q.isLoading ? (
        <div className="grid grid-cols-2 gap-1 md:grid-cols-3 xl:grid-cols-4" aria-busy>
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-36 rounded-[6px]" />
          ))}
        </div>
      ) : q.isError ? (
        <QueryState error={q.error} onRetry={() => q.refetch()} />
      ) : grouped.length === 0 ? (
        <div className="grid min-h-[240px] place-items-center rounded-[6px] border border-border bg-surface/40 text-center">
          <div className="grid gap-2">
            <p className="font-semibold">No templates match</p>
            <button className="text-sm text-grade hover:underline" onClick={() => { setSearch(""); setCat(null); }}>
              Clear filters
            </button>
          </div>
        </div>
      ) : (
        <div className="grid gap-10">
          {grouped.map(([c, list]) => (
            <section key={c} aria-label={c}>
              <h2 className="mb-3 text-[15px] font-semibold">{c}</h2>
              <ul className="grid grid-cols-2 gap-1 md:grid-cols-3 xl:grid-cols-4">
                {list.map((t) => {
                  const Icon = iconFor(t);
                  return (
                    <li key={t.slug}>
                      <Link href={`/app/templates/${t.slug}`} className="group flex h-full min-h-36 flex-col justify-between gap-6 rounded-[6px] border border-border bg-surface p-4 transition-colors hover:border-border-strong hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <Icon className="size-5 text-subtle group-hover:text-fg" aria-hidden />
                        <div className="min-w-0">
                          <p className="truncate text-[14.5px] font-semibold">{t.name}</p>
                          <p className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-muted">{t.description}</p>
                          <p className="mt-2 text-[11.5px] text-subtle">{t.inputs.length ? `${t.inputs.map((i) => i.label).join(", ")}` : "Text only"}</p>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </PageFrame>
  );
}

export function TemplateRunner({ slug }: { slug: string }) {
  const q = useApps();
  const t = q.data?.find((a) => a.slug === slug) ?? null;
  if (q.isLoading) {
    return (
      <PageFrame title="Template">
        <QueryState loading />
      </PageFrame>
    );
  }
  if (q.isError || !t) {
    return (
      <PageFrame title={q.isError ? "Template" : "Template not found"}>
        {q.isError ? <QueryState error={q.error instanceof ApiError ? q.error : new Error("x")} onRetry={() => q.refetch()} /> : null}
        <div className="grid min-h-[240px] place-items-center rounded-[6px] border border-border bg-surface/40 text-center">
          <div className="grid gap-2">
            <p className="font-semibold">{q.isError ? "Couldn't load templates" : "That template doesn't exist"}</p>
            <Link href="/app/templates" className="text-sm text-grade hover:underline">
              Browse templates
            </Link>
          </div>
        </div>
      </PageFrame>
    );
  }
  return <Runner key={t.slug} t={t} />;
}

function Runner({ t }: { t: AppTemplateDTO }) {
  const m = useKindModels([t.kind], t.modelId);
  const create = useCreateGenerations();
  const [assets, setAssets] = React.useState<Record<string, AssetDTO | null>>({});
  const [values, setValues] = React.useState<Record<string, string>>(() => Object.fromEntries((t.fields ?? []).map((f) => [f.key, f.type === "select" ? (f.options?.[0] ?? "") : ""])));
  const [busy, setBusy] = React.useState(false);
  const inputKey = (i: number, role: string) => `${i}:${role}`;

  const prompt = React.useMemo(() => renderAppPrompt(t, values), [t, values]);
  const params = React.useMemo(() => ({ ...t.params, prompt }), [t.params, prompt]);
  const missingInput = t.inputs.findIndex((inp, i) => inp.required && !assets[inputKey(i, inp.role)]);
  const missingField = (t.fields ?? []).find((f) => f.type === "text" && !values[f.key]?.trim());
  const invalid = missingInput >= 0 ? `Add ${t.inputs[missingInput]!.label.toLowerCase()}.` : missingField ? `Fill in ${missingField.label.toLowerCase()}.` : !m.model ? "No model can run this yet." : null;
  const filter = React.useCallback((g: { appSlug: string | null }) => g.appSlug === t.slug, [t.slug]);

  return (
    <ToolLayout
      title={t.name}
      tabs={
        <Link href="/app/templates" className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2 text-[13px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft className="size-4" aria-hidden /> All templates
        </Link>
      }
      panel={
        <>
          <p className="text-[13.5px] leading-relaxed text-muted">{t.description}</p>
          <ModelRow m={m} title="Choose a model" />
          {t.inputs.map((inp, i) => {
            const accept = (inp.accept ?? "image/*").startsWith("video") ? "video" : (inp.accept ?? "").startsWith("audio") ? "audio" : "image";
            const k = inputKey(i, inp.role);
            return (
              <Field key={k} label={inp.label} hint={inp.required ? undefined : "Optional"}>
                <AssetSlot label={inp.label} accept={accept} value={assets[k] ?? null} onChange={(a) => setAssets((s) => ({ ...s, [k]: a }))} />
              </Field>
            );
          })}
          {(t.fields ?? []).map((f) => (
            <Field key={f.key} label={f.label} htmlFor={`f-${f.key}`}>
              {f.type === "select" ? (
                <Select value={values[f.key]} onValueChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))}>
                  <SelectTrigger id={`f-${f.key}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {f.options?.map((o) => (
                      <SelectItem key={o} value={o}>
                        {o}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input id={`f-${f.key}`} value={values[f.key] ?? ""} onChange={(e) => setValues((s) => ({ ...s, [f.key]: e.target.value }))} />
              )}
            </Field>
          ))}
          <details className="rounded-[6px] border border-border px-3 py-2 text-[13px]">
            <summary className="cursor-pointer text-muted">Prompt sent to the model</summary>
            <p className="mt-2 leading-relaxed text-fg">{prompt}</p>
          </details>
          {!t.inputs.length && !(t.fields ?? []).length ? <Notice>This template needs nothing else. Press the button.</Notice> : null}
        </>
      }
      footer={
        <ToolGenerateButton
          label={`Run ${t.name}`}
          icon={Sparkles}
          kind={t.kind}
          model={m.model}
          params={params}
          invalidReason={invalid}
          busy={busy}
          onClick={async () => {
            setBusy(true);
            const inputs = t.inputs.flatMap((inp, i) => {
              const a = assets[inputKey(i, inp.role)];
              return a ? [{ role: inp.role as InputRole, assetId: a.id }] : [];
            });
            await create([{ kind: t.kind, modelId: m.model!.id, params, inputs, appSlug: t.slug, idempotencyKey: newBatchKey("app") }], "Started");
            setBusy(false);
          }}
        />
      }
      results={<ToolResults kinds={[t.kind]} filter={filter} title="Results" emptyIcon={LayoutTemplate} emptyTitle={`${t.name} results appear here`} />}
    />
  );
}
