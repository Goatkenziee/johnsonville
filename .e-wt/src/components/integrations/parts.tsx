"use client";
import * as React from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "@/components/ui";
import { cn } from "@/lib/utils";

/** Origin of this studio (empty during SSR, then window.location.origin). */
export function useOrigin(): string {
  return React.useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );
}

/** Section frame of the hub: anchor id, title, one-line lede, body. */
export function Section({ id, title, lede, children, actions }: { id: string; title: string; lede?: React.ReactNode; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-6 border-t border-border pt-8 first:border-t-0 first:pt-0">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${id}-h`} className="text-[18px] font-semibold tracking-tight">
            {title}
          </h2>
          {lede ? <p className="mt-1 max-w-[68ch] text-[13.5px] leading-relaxed text-muted">{lede}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Logo-free provider mark: two letters on a quiet square. */
export function Monogram({ name, className }: { name: string; className?: string }) {
  const letters = name.replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
  return (
    <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-[6px] border border-border-strong bg-surface-2 text-[13px] font-bold tracking-tight text-fg", className)}>
      {letters}
    </span>
  );
}

export type Health = "connected" | "attention" | "off";
const HEALTH: Record<Health, { label: string; dot: string }> = {
  connected: { label: "Connected", dot: "bg-success" },
  attention: { label: "Needs attention", dot: "bg-warning" },
  off: { label: "Not connected", dot: "bg-disabled" },
};
export function HealthTag({ health, label }: { health: Health; label?: string }) {
  const h = HEALTH[health];
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted">
      <span className={cn("size-2 rounded-full", h.dot)} aria-hidden />
      {label ?? h.label}
    </span>
  );
}

export function copyText(text: string, what = "Copied") {
  void navigator.clipboard.writeText(text).then(
    () => toast.success(what),
    () => toast.error("Couldn't copy. Select the text and copy it manually."),
  );
}

/** A monospaced block with a copy button. */
export function CopyBlock({ text, label, className }: { text: string; label: string; className?: string }) {
  const [done, setDone] = React.useState(false);
  return (
    <div className={cn("relative rounded-[6px] border border-border bg-background", className)}>
      <pre tabIndex={0} aria-label={label} className="overflow-x-auto p-3 pr-20 text-[12.5px] leading-relaxed text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <code>{text}</code>
      </pre>
      <button
        type="button"
        onClick={() => {
          copyText(text, `${label} copied`);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }}
        className="absolute right-2 top-2 inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-border-strong bg-surface px-2 text-xs font-medium text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        {done ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** Row container used by lists of accounts / servers / keys. */
export function Card({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-[6px] border border-border bg-surface", className)} {...p} />;
}
