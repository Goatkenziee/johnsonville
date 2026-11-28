"use client";
import * as React from "react";
import { Select as S, Slider as Sl, Switch as Sw, Tabs as Tb, ToggleGroup as TG, Checkbox as Cb, RadioGroup as RG } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { inputBase } from "./input";

// --- Select -----------------------------------------------------------------
export const Select = S.Root;
export const SelectGroup = S.Group;
export const SelectValue = S.Value;
export function SelectTrigger({ className, children, ...props }: React.ComponentProps<typeof S.Trigger>) {
  return (
    <S.Trigger className={cn(inputBase, "flex h-9 items-center justify-between gap-2 text-left data-[placeholder]:text-subtle", className)} {...props}>
      {children}
      <S.Icon asChild>
        <ChevronDown className="size-4 opacity-60" />
      </S.Icon>
    </S.Trigger>
  );
}
export function SelectContent({ className, children, position = "popper", ...props }: React.ComponentProps<typeof S.Content>) {
  return (
    <S.Portal>
      <S.Content
        position={position}
        sideOffset={6}
        className={cn("z-50 max-h-80 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border border-border-strong bg-elevated text-fg shadow-panel", className)}
        {...props}
      >
        <S.Viewport className="p-1">{children}</S.Viewport>
      </S.Content>
    </S.Portal>
  );
}
export function SelectItem({ className, children, ...props }: React.ComponentProps<typeof S.Item>) {
  return (
    <S.Item className={cn("relative flex cursor-default select-none items-center rounded-lg py-2 pl-8 pr-2.5 text-sm outline-none data-[highlighted]:bg-elevated-2 data-[disabled]:opacity-50", className)} {...props}>
      <S.ItemIndicator className="absolute left-2.5">
        <Check className="size-4 text-grade" />
      </S.ItemIndicator>
      <S.ItemText>{children}</S.ItemText>
    </S.Item>
  );
}

// --- Switch / Checkbox / Radio ---------------------------------------------------
export function Switch({ className, ...props }: React.ComponentProps<typeof Sw.Root>) {
  return (
    <Sw.Root
      className={cn("peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-border-strong bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 data-[state=checked]:border-grade data-[state=checked]:bg-grade", className)}
      {...props}
    >
      <Sw.Thumb className="pointer-events-none block size-4 translate-x-0.5 rounded-full bg-fg shadow transition-transform data-[state=checked]:translate-x-[18px] data-[state=checked]:bg-background" />
    </Sw.Root>
  );
}
export function Checkbox({ className, ...props }: React.ComponentProps<typeof Cb.Root>) {
  return (
    <Cb.Root className={cn("peer size-4 shrink-0 rounded border border-input-border bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:border-grade data-[state=checked]:bg-grade data-[state=checked]:text-background", className)} {...props}>
      <Cb.Indicator className="flex items-center justify-center">
        <Check className="size-3" strokeWidth={3} />
      </Cb.Indicator>
    </Cb.Root>
  );
}
export const RadioGroup = ({ className, ...props }: React.ComponentProps<typeof RG.Root>) => <RG.Root className={cn("grid gap-2", className)} {...props} />;
export function RadioGroupItem({ className, ...props }: React.ComponentProps<typeof RG.Item>) {
  return (
    <RG.Item className={cn("aspect-square size-4 rounded-full border border-input-border bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:border-grade", className)} {...props}>
      <RG.Indicator className="flex items-center justify-center after:block after:size-2 after:rounded-full after:bg-grade" />
    </RG.Item>
  );
}

// --- Slider --------------------------------------------------------------------
export function Slider({ className, ...props }: React.ComponentProps<typeof Sl.Root>) {
  return (
    <Sl.Root className={cn("relative flex w-full touch-none select-none items-center py-1.5", className)} {...props}>
      <Sl.Track className="relative h-1 w-full grow overflow-hidden rounded-full bg-surface-2">
        <Sl.Range className="absolute h-full bg-grade" />
      </Sl.Track>
      {(props.value ?? props.defaultValue ?? [0]).map((_, i) => (
        <Sl.Thumb key={i} className="block size-4 rounded-full border-2 border-grade bg-background shadow transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      ))}
    </Sl.Root>
  );
}

// --- Tabs ----------------------------------------------------------------------
export const Tabs = Tb.Root;
export function TabsList({ className, ...props }: React.ComponentProps<typeof Tb.List>) {
  return <Tb.List className={cn("inline-flex items-center gap-1 rounded-xl border border-border bg-surface p-1", className)} {...props} />;
}
export function TabsTrigger({ className, ...props }: React.ComponentProps<typeof Tb.Trigger>) {
  return (
    <Tb.Trigger
      className={cn("inline-flex h-8 items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:bg-elevated data-[state=active]:text-fg data-[state=active]:shadow-sm [&_svg]:size-4", className)}
      {...props}
    />
  );
}
export function TabsContent({ className, ...props }: React.ComponentProps<typeof Tb.Content>) {
  return <Tb.Content className={cn("mt-4 focus-visible:outline-none", className)} {...props} />;
}

// --- Segmented control (aspect ratio, duration, count) ---------------------------
export function Segmented<T extends string>({
  value,
  onValueChange,
  options,
  className,
  size = "md",
  "aria-label": ariaLabel,
}: {
  value: T;
  onValueChange: (v: T) => void;
  options: Array<{ value: T; label: React.ReactNode; title?: string; disabled?: boolean }>;
  className?: string;
  size?: "sm" | "md";
  "aria-label"?: string;
}) {
  return (
    <TG.Root
      type="single"
      value={value}
      aria-label={ariaLabel}
      onValueChange={(v) => v && onValueChange(v as T)}
      className={cn("inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-surface p-1", className)}
    >
      {options.map((o) => (
        <TG.Item
          key={o.value}
          value={o.value}
          title={o.title}
          disabled={o.disabled}
          className={cn(
            "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium text-muted transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 data-[state=on]:bg-elevated data-[state=on]:text-fg data-[state=on]:shadow-sm",
            size === "sm" ? "h-7 px-2 text-xs" : "h-8 px-3 text-sm",
          )}
        >
          {o.label}
        </TG.Item>
      ))}
    </TG.Root>
  );
}
