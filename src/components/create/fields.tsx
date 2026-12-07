"use client";
/**
 * Small building blocks of the shot setup composer (mockup create-video.html):
 * `Field` (label row + control), `Seg` (slate-style segmented radio group with Daylight
 * selection), `TokenPill` (rounded token button: model pill, mobile setting chips) and
 * `LensDot` (the model pill's lens mark).
 */
import * as React from "react";
import { cn } from "@/lib/utils";

export function Field({
  label,
  hint,
  action,
  htmlFor,
  id,
  className,
  children,
}: {
  label: React.ReactNode;
  /** Quiet text on the right of the label ("Optional", "Use @ to cast"). */
  hint?: React.ReactNode;
  /** Link-style action on the right ("See all 64"). Rendered instead of hint when both are set. */
  action?: React.ReactNode;
  htmlFor?: string;
  id?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const Label = htmlFor ? "label" : "p";
  return (
    <div className={cn("min-w-0", className)}>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <Label id={id} htmlFor={htmlFor} className="text-[12.5px] font-semibold text-fg">
          {label}
        </Label>
        {action ?? (hint ? <span className="text-xs text-subtle">{hint}</span> : null)}
      </div>
      {children}
    </div>
  );
}

export interface SegOption<T extends string | number> {
  value: T;
  label: React.ReactNode;
  /** Accessible name when the label is an icon. */
  ariaLabel?: string;
  disabled?: boolean;
  title?: string;
}

/** Slate-style segmented control (radio group). Arrow keys move the selection. */
export function Seg<T extends string | number>({
  value,
  onChange,
  options,
  className,
  size = "md",
  "aria-label": ariaLabel,
  "aria-labelledby": labelledBy,
}: {
  value: T | null;
  onChange: (v: T) => void;
  options: SegOption<T>[];
  className?: string;
  size?: "sm" | "md";
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
  const selectedIdx = options.findIndex((o) => o.value === value);
  const focusIdx = selectedIdx >= 0 ? selectedIdx : (enabled[0] ?? 0);
  const move = (from: number, dir: 1 | -1) => {
    const pos = enabled.indexOf(from);
    const next = enabled[(pos + dir + enabled.length) % enabled.length];
    if (next === undefined) return;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={labelledBy}
      className={cn("inline-flex overflow-hidden rounded-[6px] border border-border-strong", className)}
    >
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={o.ariaLabel}
            title={o.title}
            disabled={o.disabled}
            tabIndex={i === focusIdx ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                e.preventDefault();
                move(i, 1);
              } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                e.preventDefault();
                move(i, -1);
              }
            }}
            className={cn(
              "inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap border-r border-border-strong px-2 font-[560] text-muted transition-colors last:border-r-0 hover:bg-surface-2 hover:text-fg focus-visible:relative focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:pointer-events-none disabled:text-disabled",
              size === "sm" ? "h-[30px] text-[12.5px]" : "h-[34px] text-[13px]",
              on && "bg-[var(--daylight-soft)] text-grade shadow-[inset_0_0_0_1px_var(--daylight)] hover:bg-[var(--daylight-soft)] hover:text-grade",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Aspect-ratio glyph for Frame options ("16:9" → a 16×9 outline). */
export function AspectGlyph({ ratio, max = 18 }: { ratio: string; max?: number }) {
  const [w, h] = ratio.split(":").map(Number) as [number, number];
  const k = max / Math.max(w || 1, h || 1);
  return (
    <span
      aria-hidden
      className="inline-block rounded-[1px] border-[1.5px] border-current"
      style={{ width: Math.max(6, Math.round((w || 1) * k)), height: Math.max(6, Math.round((h || 1) * k)) }}
    />
  );
}

export const TokenPill = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }>(
  ({ className, active, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-border-strong bg-surface-2 px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring text-[13.5px] font-[560] text-fg transition-colors hover:border-subtle disabled:opacity-50 [&_svg]:size-4",
        active && "border-grade text-grade",
        className,
      )}
      {...props}
    />
  ),
);
TokenPill.displayName = "TokenPill";

/**
 * Vendor mark for the model pill / picker rows: a small square monogram (no gradients, no art).
 * `seed` is the vendor name.
 */
export function LensDot({ seed = "", size = 22 }: { seed?: string; size?: number }) {
  const letter = (seed.trim()[0] ?? "M").toUpperCase();
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-[4px] border border-border-strong bg-elevated font-semibold text-fg"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.5) }}
    >
      {letter}
    </span>
  );
}
export { LensDot as VendorMark };

/** Visually hidden text. */
export function VH({ children }: { children: React.ReactNode }) {
  return <span className="sr-only">{children}</span>;
}
