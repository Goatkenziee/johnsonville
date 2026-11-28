"use client";
/**
 * GenerateButton: the one Tungsten action of a composer. Shows what you'll get and what it
 * costs ("Generate 4 videos | 48 credits"), with a live, debounced estimate from
 * `api.estimate`, the expected wait and the refund promise underneath. Disabled with the
 * reason when the composer is invalid.
 *
 *   <GenerateButton composer={c} onSubmitted={(gens) => focusGroup(gens[0].id)} />
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { ImageIcon, Loader2, Video } from "lucide-react";
import { toast } from "@/components/ui";
import { api, ApiError } from "@/lib/api/client";
import type { EstimateDTO, GenerationDTO } from "@/lib/api/types";
import { cn, formatCredits } from "@/lib/utils";
import { etaText, unitPrice, type UseComposer } from "./use-composer";

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Live credit estimate for the whole submit (all takes). `null` while unknown. */
export function useEstimate(c: UseComposer): { total: number | null; per: number | null; billing: EstimateDTO["billing"] | null; loading: boolean } {
  const { model, kind, params, state } = c;
  const body = React.useMemo(() => (model && kind ? { kind, modelId: model.id, params } : null), [model, kind, params]);
  const debounced = useDebounced(body, 350);
  const key = JSON.stringify(debounced);
  const q = useQuery({
    queryKey: ["estimate", key],
    queryFn: () => api.estimate(debounced!),
    enabled: !!debounced,
    staleTime: 60_000,
    retry: false,
  });
  const multiplier = state.modality === "video" ? state.takes : 1;
  if (q.data) return { total: q.data.credits * multiplier, per: state.modality === "video" ? q.data.credits : null, billing: q.data.billing, loading: q.isFetching };
  if (!model) return { total: null, per: null, billing: null, loading: q.isLoading };
  // Fallback from the catalog price while the estimate loads / if it fails.
  const unit = unitPrice(model, state.resolution);
  const per = model.pricing.unit === "second" ? unit * (state.durationSec ?? 5) : unit * (state.modality === "image" ? state.takes : 1);
  return {
    total: model.billing === "mock" ? 0 : Math.round(per * multiplier),
    per: state.modality === "video" ? Math.round(per) : null,
    billing: model.billing === "free" ? "platform" : model.billing,
    loading: q.isLoading,
  };
}

function noun(modality: "image" | "video", n: number) {
  return modality === "video" ? (n === 1 ? "video" : "videos") : n === 1 ? "image" : "images";
}

export interface GenerateButtonProps {
  composer: UseComposer;
  /** Called with the created generations after a successful submit. */
  onSubmitted?: (gens: GenerationDTO[]) => void;
  /** Override the verb ("Upscale", "Lip sync"). */
  verb?: string;
  /** Hide the helper line (compact mobile dock). */
  compact?: boolean;
  className?: string;
}

/** Submit the composer with toasts and error mapping. Exposed for keyboard shortcuts. */
export function useGenerate(c: UseComposer, onSubmitted?: (gens: GenerationDTO[]) => void) {
  const router = useRouter();
  return React.useCallback(async () => {
    if (c.invalidReason || c.submitting) {
      if (c.invalidReason) toast.message(c.invalidReason);
      return;
    }
    const n = c.state.takes;
    try {
      const gens = await c.submit();
      if (!gens.length) return;
      toast.success(`Generating ${n} ${noun(c.state.modality, n)}`);
      onSubmitted?.(gens);
    } catch (e) {
      if (e instanceof ApiError && e.status === 402) {
        toast.error("Not enough credits for this.", { action: { label: "Top up", onClick: () => router.push("/app/billing") } });
      } else {
        toast.error(e instanceof ApiError ? e.message : "Couldn't start the generation. Try again.");
      }
    }
  }, [c, onSubmitted, router]);
}

export function GenerateButton({ composer: c, onSubmitted, verb = "Generate", compact, className }: GenerateButtonProps) {
  const est = useEstimate(c);
  const go = useGenerate(c, onSubmitted);
  const n = c.state.takes;
  const offline = est.billing === "mock" || c.model?.billing === "mock";
  const byok = est.billing === "byok";
  const disabled = !!c.invalidReason || c.submitting;
  const Icon = c.state.modality === "video" ? Video : ImageIcon;
  const reasonId = React.useId();

  return (
    <div className={cn("grid gap-2", className)}>
      <button
        type="button"
        onClick={() => void go()}
        disabled={disabled}
        aria-describedby={reasonId}
        className={cn(
          "group flex h-[52px] w-full items-stretch overflow-hidden rounded-[6px] bg-accent text-accent-fg transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface active:bg-accent-active",
          disabled && "cursor-not-allowed bg-elevated text-subtle hover:bg-elevated",
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5 px-4 text-[15px] font-semibold">
          {c.submitting ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : <Icon className="size-4 shrink-0" aria-hidden />}
          <span className="truncate">
            {verb} {n} {noun(c.state.modality, n)}
          </span>
        </span>
        <span className={cn("flex shrink-0 flex-col items-end justify-center border-l px-4 text-right", disabled ? "border-border" : "border-black/15")}>
          {offline ? (
            <>
              <span className="text-[13px] font-semibold leading-tight">Offline preview</span>
              <span className="text-[11.5px] leading-tight opacity-75">No credits</span>
            </>
          ) : byok ? (
            <>
              <span className="text-[13px] font-semibold leading-tight">Your key</span>
              <span className="text-[11.5px] leading-tight opacity-75">No credits</span>
            </>
          ) : (
            <>
              <span className="t-data text-[15px] font-bold leading-tight" aria-live="polite">
                {est.total == null ? "…" : `${formatCredits(est.total)} credits`}
              </span>
              {est.per != null && n > 1 ? <span className="t-data text-[11.5px] leading-tight opacity-75">{formatCredits(est.per)} each</span> : null}
            </>
          )}
        </span>
      </button>
      {!compact ? (
        <p id={reasonId} className="flex items-center justify-between gap-3 text-xs text-subtle">
          {c.invalidReason && !c.modelsLoading ? (
            <span className="text-muted">{c.invalidReason}</span>
          ) : (
            <>
              <span>{etaText(c.model, c.state, offline)}</span>
              <span>Failed results are refunded</span>
            </>
          )}
        </p>
      ) : (
        <span id={reasonId} className="sr-only">
          {c.invalidReason ?? ""}
        </span>
      )}
    </div>
  );
}
