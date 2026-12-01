"use client";
/**
 * Tools kit (UI-D): the pieces every tool page (voices, enhance, storyboards, templates)
 * shares so they look and behave like /app/video:
 *
 *   const m = useKindModels(["upscale-image"]);
 *   <ToolLayout title="Upscale and edit" tabs={<ToolTabs ... />} panel={...} footer={<ToolGenerateButton ... />} results={<ToolResults kinds={["upscale-image"]} />} />
 *
 * - `useKindModels`  models that can perform one of the given TaskKinds (+ selection)
 * - `ModelRow`       model pill + caption + picker dialog (from the create kit)
 * - `ToolGenerateButton` the one Tungsten action with a live credit estimate
 * - `useCreateGenerations` submit bodies with the same toasts / 402 handling as the composer
 * - `waitForGeneration` poll one generation until it settles (used for TTS → avatar chains)
 * - `ToolLayout` / `ToolTabs` the page frame (tool strip, 400px Booth column, results stage)
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Loader2, type LucideIcon } from "lucide-react";
import { toast } from "@/components/ui";
import { ModelPickerDialog, ModelPill, modelCaption } from "@/components/create/model-picker";
import { api, ApiError, qk } from "@/lib/api/client";
import type { EstimateDTO, GenerationDTO, ModelSummaryDTO } from "@/lib/api/types";
import type { CreateGenerationInput, GenerationParams, TaskKind } from "@/lib/types/generation";
import { cn, formatCredits } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export interface KindModels {
  models: ModelSummaryDTO[];
  model: ModelSummaryDTO | null;
  setModelId: (id: string) => void;
  loading: boolean;
  error: unknown;
}

/** All visible models (one shared query), filtered to those that can do one of `kinds`. */
export function useKindModels(kinds: TaskKind[], preferred?: string | null): KindModels {
  const q = useQuery({ queryKey: qk.models({}), queryFn: () => api.models(), staleTime: 5 * 60_000 });
  const key = kinds.join(",");
  const models = React.useMemo(
    () =>
      (q.data ?? [])
        .filter((m) => !m.hidden && m.kinds.some((k) => key.split(",").includes(k)))
        .sort((a, b) => Number(b.available) - Number(a.available) || b.quality - a.quality || b.speed - a.speed),
    [q.data, key],
  );
  const [picked, setPicked] = React.useState<string | null>(preferred ?? null);
  const model = models.find((m) => m.id === picked) ?? models.find((m) => m.id === preferred) ?? models[0] ?? null;
  return { models, model, setModelId: setPicked, loading: q.isLoading, error: q.error };
}

/** Model pill with its one-line caption and the picker dialog. */
export function ModelRow({ m, title = "Choose a model", className }: { m: KindModels; title?: string; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const caption = modelCaption(m.model);
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <ModelPill model={m.model} loading={m.loading} onClick={() => setOpen(true)} disabled={m.models.length < 1} />
      <div className="min-w-0 text-xs leading-snug text-subtle">
        {m.error ? (
          <span className="text-danger">Couldn&apos;t load models.</span>
        ) : !m.loading && !m.models.length ? (
          <span>No model can do this yet.</span>
        ) : (
          caption.slice(0, 2).map((l) => (
            <span key={l} className="block truncate">
              {l}
            </span>
          ))
        )}
      </div>
      <ModelPickerDialog open={open} onOpenChange={setOpen} models={m.models} value={m.model?.id ?? null} onSelect={m.setModelId} title={title} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Submitting
// ---------------------------------------------------------------------------

/** Generation body with optional params and inputs. */
export type GenInput = Omit<CreateGenerationInput, "inputs" | "params"> & { inputs?: CreateGenerationInput["inputs"]; params?: GenerationParams };

export function newBatchKey(prefix = "tool"): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
}

/** Map an API error to the toast every tool shows. */
export function useToastError() {
  const router = useRouter();
  return React.useCallback(
    (e: unknown, fallback = "Couldn't start the generation. Try again.") => {
      if (e instanceof ApiError && e.status === 402) {
        toast.error("Not enough credits for this.", { action: { label: "Top up", onClick: () => router.push("/app/billing") } });
      } else {
        toast.error(e instanceof ApiError ? e.message : fallback);
      }
    },
    [router],
  );
}

/** Create generations sequentially; returns null after showing an error toast. */
export function useCreateGenerations() {
  const qc = useQueryClient();
  const toastError = useToastError();
  return React.useCallback(
    async (bodies: GenInput[], success?: string): Promise<GenerationDTO[] | null> => {
      try {
        const out: GenerationDTO[] = [];
        for (const b of bodies) out.push(await api.createGeneration({ ...b, params: b.params ?? {}, inputs: b.inputs ?? [] }));
        void qc.invalidateQueries({ queryKey: ["generations"] });
        void qc.invalidateQueries({ queryKey: qk.me });
        if (success) toast.success(success);
        return out;
      } catch (e) {
        toastError(e);
        return null;
      }
    },
    [qc, toastError],
  );
}

/** Poll a generation until it succeeds (resolves) or fails / times out (rejects). */
export async function waitForGeneration(
  id: string,
  opts: { onProgress?: (p: number) => void; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<GenerationDTO> {
  const deadline = Date.now() + (opts.timeoutMs ?? 10 * 60_000);
  let delay = 1200;
  for (;;) {
    if (opts.signal?.aborted) throw new Error("Canceled");
    const g = await api.generation(id);
    opts.onProgress?.(g.progress);
    if (g.status === "succeeded") return g;
    if (g.status === "failed" || g.status === "canceled") throw new Error(g.error || (g.status === "canceled" ? "Canceled" : "The model returned an error."));
    if (Date.now() > deadline) throw new Error("This is taking longer than expected. Check your results later.");
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(4000, delay * 1.3);
  }
}

// ---------------------------------------------------------------------------
// Generate button
// ---------------------------------------------------------------------------

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useToolEstimate(kind: TaskKind | null, model: ModelSummaryDTO | null, params: GenerationParams) {
  const body = React.useMemo(() => (model && kind ? { kind, modelId: model.id, params } : null), [model, kind, params]);
  const debounced = useDebounced(body, 350);
  const q = useQuery({
    queryKey: ["estimate", JSON.stringify(debounced)],
    queryFn: () => api.estimate(debounced!),
    enabled: !!debounced,
    staleTime: 60_000,
    retry: false,
  });
  return { data: q.data ?? null, loading: q.isFetching };
}

export interface ToolGenerateButtonProps {
  /** "Upscale image", "Generate voiceover". */
  label: string;
  icon: LucideIcon;
  kind: TaskKind | null;
  model: ModelSummaryDTO | null;
  params: GenerationParams;
  /** Requests per press (estimate × count). */
  count?: number;
  /** Extra credits added by a chained step (e.g. the voice before an avatar). */
  extraCredits?: number;
  invalidReason: string | null;
  busy?: boolean;
  /** Replaces the label while busy ("Generating voice 40%"). */
  busyLabel?: string;
  onClick: () => void;
  helper?: React.ReactNode;
  className?: string;
}

export function ToolGenerateButton({
  label,
  icon: Icon,
  kind,
  model,
  params,
  count = 1,
  extraCredits = 0,
  invalidReason,
  busy,
  busyLabel,
  onClick,
  helper,
  className,
}: ToolGenerateButtonProps) {
  const est = useToolEstimate(invalidReason && !model ? null : kind, model, params);
  const billing: EstimateDTO["billing"] | null = est.data?.billing ?? (model ? (model.billing === "free" ? "platform" : model.billing) : null);
  const total = est.data ? est.data.credits * count + extraCredits : null;
  const disabled = !!invalidReason || !!busy;
  const reasonId = React.useId();
  return (
    <div className={cn("grid gap-2", className)}>
      <button
        type="button"
        onClick={() => (invalidReason ? toast.message(invalidReason) : onClick())}
        disabled={disabled}
        aria-describedby={reasonId}
        className={cn(
          "flex h-[52px] w-full items-stretch overflow-hidden rounded-[6px] bg-accent text-accent-fg transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface active:bg-accent-active",
          disabled && "cursor-not-allowed bg-elevated text-subtle hover:bg-elevated",
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5 px-4 text-[15px] font-semibold">
          {busy ? <Loader2 className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden /> : <Icon className="size-4 shrink-0" aria-hidden />}
          <span className="truncate">{busy && busyLabel ? busyLabel : label}</span>
        </span>
        <span className={cn("flex shrink-0 flex-col items-end justify-center border-l px-4 text-right", disabled ? "border-border" : "border-black/15")}>
          {billing === "mock" ? (
            <>
              <span className="text-[13px] font-semibold leading-tight">Offline preview</span>
              <span className="text-[11.5px] leading-tight opacity-75">No credits</span>
            </>
          ) : billing === "byok" ? (
            <>
              <span className="text-[13px] font-semibold leading-tight">Your key</span>
              <span className="text-[11.5px] leading-tight opacity-75">No credits</span>
            </>
          ) : (
            <span className="t-data text-[15px] font-bold leading-tight" aria-live="polite">
              {total == null ? "…" : `${formatCredits(total)} credits`}
            </span>
          )}
        </span>
      </button>
      <p id={reasonId} className="flex items-center justify-between gap-3 text-xs text-subtle">
        {invalidReason && !busy ? (
          <span className="text-muted">{invalidReason}</span>
        ) : (
          (helper ?? (
            <>
              <span>{billing === "mock" ? "Under a minute" : "Usually under two minutes"}</span>
              <span>Failed results are refunded</span>
            </>
          ))
        )}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export interface ToolTab<T extends string = string> {
  value: T;
  label: string;
  icon?: LucideIcon;
}

/** Read/write `?tab=` (replace, no scroll) with a fallback. */
export function useTabParam<T extends string>(tabs: ReadonlyArray<ToolTab<T>>, fallback: T, param = "tab"): [T, (t: T) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params.get(param);
  const value = (tabs.find((t) => t.value === raw)?.value ?? fallback) as T;
  const set = React.useCallback(
    (t: T) => {
      const next = new URLSearchParams(params.toString());
      next.set(param, t);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [params, router, pathname, param],
  );
  return [value, set];
}

/** The tool strip: a horizontal tab list across the top of a tool page. */
export function ToolTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  className,
}: {
  tabs: ReadonlyArray<ToolTab<T>>;
  value: T;
  onChange: (t: T) => void;
  label: string;
  className?: string;
}) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const idx = tabs.findIndex((t) => t.value === value);
  const move = (dir: number) => {
    const n = (idx + dir + tabs.length) % tabs.length;
    onChange(tabs[n]!.value);
    refs.current[n]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className={cn("flex items-center gap-1 overflow-x-auto [scrollbar-width:none]", className)}>
      {tabs.map((t, i) => {
        const on = t.value === value;
        const Icon = t.icon;
        return (
          <button
            key={t.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            type="button"
            id={`tab-${t.value}`}
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") {
                e.preventDefault();
                move(1);
              } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                move(-1);
              }
            }}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-2 rounded-[6px] px-3 text-[13px] font-[560] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on ? "bg-[var(--daylight-soft)] text-grade" : "text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            {Icon ? <Icon className="size-4" aria-hidden /> : null}
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Page frame for a tool: title + tool strip on top, a 400px Booth column with the inputs and
 * a pinned Generate footer on the left, the results stage on the right. Below `lg` everything
 * stacks (inputs, button, then results).
 */
export function ToolLayout({
  title,
  tabs,
  panel,
  footer,
  results,
  panelLabel,
}: {
  title: string;
  tabs?: React.ReactNode;
  panel: React.ReactNode;
  footer: React.ReactNode;
  results: React.ReactNode;
  panelLabel?: string;
}) {
  return (
    <div className="flex flex-col lg:h-full">
      <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b border-border px-4 py-3 sm:px-6">
        <h1 className="t-title text-[22px] leading-none">{title}</h1>
        {tabs ? <div className="-mx-1 min-w-0 max-w-full flex-1 px-1">{tabs}</div> : null}
      </div>
      <div className="min-h-0 flex-1 lg:grid lg:grid-cols-[400px_minmax(0,1fr)]">
        <aside aria-label={panelLabel ?? `${title} settings`} className="flex min-h-0 flex-col border-b border-border bg-surface lg:h-full lg:border-b-0 lg:border-r">
          <div className="min-h-0 flex-1 lg:overflow-y-auto">
            <div className="grid gap-5 px-4 pb-6 pt-5 sm:px-5">{panel}</div>
          </div>
          <div className="shrink-0 border-t border-border bg-surface px-4 pb-4 pt-4 sm:px-5">{footer}</div>
        </aside>
        <div className="min-w-0 px-4 pb-10 sm:px-6 lg:h-full lg:overflow-y-auto">{results}</div>
      </div>
    </div>
  );
}

/** Quiet notice inside a tool column (e.g. "This tool isn't available yet"). */
export function Notice({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "danger" }) {
  return (
    <p className={cn("rounded-[6px] border px-3 py-2.5 text-[13px] leading-snug", tone === "danger" ? "border-danger/30 bg-danger/10 text-fg" : "border-border bg-surface-2/60 text-muted")}>
      {children}
    </p>
  );
}

/** Plain page frame for account/settings style pages (title, optional lede + actions, body). */
export function PageFrame({
  title,
  lede,
  actions,
  children,
  width = "max-w-5xl",
}: {
  title: string;
  lede?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  width?: string;
}) {
  return (
    <div className="h-full overflow-y-auto">
      <div className={cn("mx-auto w-full px-4 pb-16 pt-6 sm:px-6", width)}>
        <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="t-title text-[26px] leading-tight">{title}</h1>
            {lede ? <p className="mt-1.5 max-w-[64ch] text-[14px] leading-relaxed text-muted">{lede}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
        {children}
      </div>
    </div>
  );
}

/** Shared inline loading / error block for query-backed sections. */
export function QueryState({ loading, error, onRetry, rows = 3 }: { loading?: boolean; error?: unknown; onRetry?: () => void; rows?: number }) {
  if (loading) {
    return (
      <div className="grid gap-2" aria-busy aria-label="Loading">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="h-16 animate-pulse rounded-[6px] bg-surface-2/60 motion-reduce:animate-none" />
        ))}
      </div>
    );
  }
  if (!error) return null;
  const status = error instanceof ApiError ? error.status : 0;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-border bg-surface px-4 py-3 text-[13.5px]">
      <p className="text-muted">{status === 404 ? "This isn't available on this server yet." : "Couldn't load this. Check your connection and try again."}</p>
      {onRetry ? (
        <button type="button" onClick={onRetry} className="font-semibold text-grade hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Retry
        </button>
      ) : null}
    </div>
  );
}
