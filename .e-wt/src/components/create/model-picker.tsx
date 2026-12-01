"use client";
/**
 * ModelPill + ModelPickerDialog. The pill is the token that names the camera ("Kling 4.0");
 * the dialog lists models with search, capability filter chips, quality/speed and price.
 *
 *   <ModelPill model={c.model} onClick={() => setOpen(true)} />
 *   <ModelPickerDialog open={open} onOpenChange={setOpen} models={c.modeModels} value={c.state.modelId} onSelect={c.setModel} />
 */
import * as React from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { Badge, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from "@/components/ui";
import type { ModelSummaryDTO } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { LensDot, TokenPill } from "./fields";
import { unitLabel } from "./use-composer";

export function ModelPill({
  model,
  loading,
  className,
  compact,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { model: ModelSummaryDTO | null; loading?: boolean; compact?: boolean }) {
  const name = model?.name ?? (loading ? "Loading models" : "Pick a model");
  return (
    <TokenPill
      aria-haspopup="dialog"
      aria-label={model ? `Model: ${model.name}. Change model` : name}
      className={cn("pl-1.5", compact && "h-[30px] text-[12.5px]", className)}
      {...props}
    >
      <LensDot seed={model?.vendor} size={compact ? 18 : 22} />
      <span className="max-w-[20ch] truncate">{name}</span>
      <ChevronDown className="!size-3.5 text-muted" aria-hidden />
    </TokenPill>
  );
}

/** One line under the pill that says what the model can do ("Up to 10 s with sound."). */
export function modelCaption(m: ModelSummaryDTO | null): string[] {
  if (!m) return [];
  const c = m.capabilities;
  const lines: string[] = [];
  if (m.modality === "video") {
    const max = c.maxDurationSec ?? (c.durations?.length ? Math.max(...c.durations) : null);
    lines.push(`${max ? `Up to ${max} s` : "Short clips"}${c.nativeAudio ? " with sound" : ""}.`);
    if (c.supportsEndFrame) lines.push("Takes start and end frames.");
    else if (m.kinds.includes("image-to-video")) lines.push("Takes a start frame.");
  } else {
    const res = c.resolutions?.at(-1);
    lines.push(`${res ? `Up to ${res.toUpperCase()}` : "Stills"}${c.maxOutputs ? `, ${c.maxOutputs} at once` : ""}.`);
    if (m.kinds.includes("image-edit")) lines.push("Edits from your references.");
  }
  return lines;
}

type Cap = "audio" | "endframe" | "4k" | "multishot" | "fast";
const CAPS: Array<{ id: Cap; label: string; test: (m: ModelSummaryDTO) => boolean; video?: boolean }> = [
  { id: "audio", label: "Audio", video: true, test: (m) => !!m.capabilities.nativeAudio || m.tags.includes("audio") },
  { id: "endframe", label: "End frame", video: true, test: (m) => !!m.capabilities.supportsEndFrame },
  {
    id: "4k",
    label: "4K",
    test: (m) => !!m.capabilities.resolutions?.some((r) => r === "2160p" || r === "4k") || m.tags.includes("4k"),
  },
  { id: "multishot", label: "Multi-shot", video: true, test: (m) => !!m.capabilities.multiShot },
  { id: "fast", label: "Fast", test: (m) => m.speed >= 4 || m.tags.includes("fast") },
];

function Meter({ value, label }: { value: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5" aria-label={`${label} ${value} of 5`}>
      <span className="text-[11.5px] text-subtle" aria-hidden>
        {label}
      </span>
      <span className="inline-flex gap-[2px]" aria-hidden>
        {[1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={cn("h-2.5 w-[3px]", i <= value ? "bg-fg" : "bg-elevated-2")} />
        ))}
      </span>
    </span>
  );
}

export function ModelPickerDialog({
  open,
  onOpenChange,
  models,
  value,
  onSelect,
  title = "Choose a model",
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  models: ModelSummaryDTO[];
  value: string | null;
  onSelect: (id: string) => void;
  title?: string;
}) {
  const [q, setQ] = React.useState("");
  const [caps, setCaps] = React.useState<Cap[]>([]);
  const isVideo = models.some((m) => m.modality === "video");
  const capList = CAPS.filter((c) => isVideo || !c.video).filter((c) => models.some(c.test));

  const list = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return models
      .filter((m) => !needle || `${m.name} ${m.vendor} ${m.tags.join(" ")} ${m.description}`.toLowerCase().includes(needle))
      .filter((m) => caps.every((c) => CAPS.find((x) => x.id === c)!.test(m)))
      .sort((a, b) => Number(b.available) - Number(a.available) || b.quality - a.quality || b.speed - a.speed);
  }, [models, q, caps]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="max-h-[86vh] grid-rows-[auto_auto_minmax(0,1fr)] gap-3 p-0">
        <div className="px-5 pt-5">
          <DialogTitle className="t-title text-[22px]">{title}</DialogTitle>
          <DialogDescription className="mt-1">Prices are credits per unit. Offline previews cost nothing.</DialogDescription>
        </div>
        <div className="grid gap-3 px-5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
            <Input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search models"
              aria-label="Search models"
              className="h-10 pl-9"
            />
          </div>
          {capList.length ? (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by capability">
              {capList.map((c) => {
                const on = caps.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setCaps((x) => (on ? x.filter((y) => y !== c.id) : [...x, c.id]))}
                    className={cn(
                      "h-7 rounded-full border px-3 text-[12.5px] font-[560] transition-colors",
                      on ? "border-grade bg-[var(--daylight-soft)] text-grade" : "border-border-strong text-muted hover:text-fg",
                    )}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
        <div role="listbox" aria-label="Models" className="min-h-0 overflow-y-auto border-t border-border px-2 py-2">
          {list.length === 0 ? (
            <p className="px-3 py-10 text-center text-sm text-muted">No model matches. Clear a filter or the search.</p>
          ) : (
            list.map((m) => {
              const on = m.id === value;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="option"
                  aria-selected={on}
                  disabled={!m.available}
                  onClick={() => {
                    onSelect(m.id);
                    onOpenChange(false);
                  }}
                  className={cn(
                    "grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-[6px] px-3 py-3 text-left transition-colors hover:bg-elevated-2 focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:opacity-50",
                    on && "bg-[var(--daylight-soft)]",
                  )}
                >
                  <LensDot seed={m.vendor} size={26} />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={cn("text-[14px] font-semibold", on && "text-grade")}>{m.name}</span>
                      <span className="text-[12.5px] text-subtle">{m.vendor}</span>
                      {m.billing === "mock" ? <Badge variant="neutral">Offline preview</Badge> : null}
                      {m.billing === "byok" ? <Badge variant="grade">Your key</Badge> : null}
                    </span>
                    <span className="mt-1 line-clamp-1 block text-[12.5px] text-muted">{m.description}</span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                      <Meter value={m.quality} label="Quality" />
                      <Meter value={m.speed} label="Speed" />
                      {m.tags.slice(0, 4).map((t) => (
                        <span key={t} className="text-[11.5px] capitalize text-subtle">
                          {t.replace(/-/g, " ")}
                        </span>
                      ))}
                    </span>
                  </span>
                  <span className="flex items-center gap-3 text-right">
                    <span>
                      <span className="t-data block text-[15px] font-semibold text-fg">{m.billing === "mock" ? 0 : m.pricing.credits}</span>
                      <span className="block text-[11.5px] text-subtle">credits {unitLabel(m.pricing.unit)}</span>
                    </span>
                    <Check className={cn("size-4 text-grade", on ? "opacity-100" : "opacity-0")} aria-hidden />
                  </span>
                </button>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
