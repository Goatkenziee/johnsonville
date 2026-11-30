"use client";
import * as React from "react";
import { Pencil, Plus, X } from "lucide-react";
import { Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui";
import { cn } from "@/lib/utils";

/** Click-to-edit text. Enter saves (Cmd/Ctrl+Enter when multiline), Escape cancels, blur saves. */
export function EditText({
  value,
  onSave,
  editable = true,
  multiline,
  placeholder = "Add",
  className,
  label,
}: {
  value: string;
  onSave: (v: string) => void;
  editable?: boolean;
  multiline?: boolean;
  placeholder?: string;
  className?: string;
  label: string;
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value);

  const commit = () => {
    setEditing(false);
    const v = draft.trim();
    if (v !== value.trim() && (v || value)) onSave(v);
  };

  if (!editable) return <p className={cn("text-[13.5px] leading-relaxed", className)}>{value || <span className="text-subtle">None</span>}</p>;

  if (editing) {
    const common = {
      autoFocus: true,
      value: draft,
      "aria-label": label,
      onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => setDraft(e.target.value),
      onBlur: commit,
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === "Escape") {
          setDraft(value);
          setEditing(false);
        } else if (e.key === "Enter" && (!multiline || e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          commit();
        }
      },
    };
    return multiline ? (
      <textarea
        {...common}
        rows={Math.min(8, Math.max(3, Math.ceil(draft.length / 60)))}
        className={cn("w-full resize-y rounded-[6px] border border-ring bg-background px-2.5 py-1.5 text-[13.5px] leading-relaxed outline-none", className)}
      />
    ) : (
      <input {...common} className={cn("h-8 w-full rounded-[6px] border border-ring bg-background px-2.5 text-[13.5px] outline-none", className)} />
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        setDraft(value);
        setEditing(true);
      }}
      aria-label={`Edit ${label}`}
      className={cn(
        "group -mx-1.5 flex w-[calc(100%+0.75rem)] items-start gap-2 rounded-[6px] px-1.5 py-0.5 text-left text-[13.5px] leading-relaxed outline-none transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <span className="min-w-0 flex-1">{value || <span className="text-subtle">{placeholder}</span>}</span>
      <Pencil className="mt-1 size-3 flex-none text-subtle opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
    </button>
  );
}

export function EditNumber({
  value,
  onSave,
  editable = true,
  min,
  max,
  step = 1,
  suffix,
  label,
}: {
  value: number;
  onSave: (v: number) => void;
  editable?: boolean;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  label: string;
}) {
  const [draft, setDraft] = React.useState(String(value));
  const [seen, setSeen] = React.useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(String(value));
  }
  if (!editable)
    return (
      <span className="t-data text-[13.5px]">
        {value}
        {suffix ? ` ${suffix}` : ""}
      </span>
    );
  const commit = () => {
    const n = Number(draft);
    if (!Number.isFinite(n)) return setDraft(String(value));
    const c = Math.min(max, Math.max(min, n));
    setDraft(String(c));
    if (c !== value) onSave(c);
  };
  return (
    <span className="inline-flex items-center gap-2">
      <Input
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={draft}
        aria-label={label}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        className="t-data h-8 w-20 px-2 text-[13px]"
      />
      {suffix ? <span className="text-[12.5px] text-subtle">{suffix}</span> : null}
    </span>
  );
}

export function EditSelect<T extends string>({
  value,
  options,
  onSave,
  editable = true,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onSave: (v: T) => void;
  editable?: boolean;
  label: string;
}) {
  const current = options.find((o) => o.value === value)?.label ?? value;
  if (!editable) return <span className="text-[13.5px]">{current}</span>;
  return (
    <Select value={value} onValueChange={(v) => onSave(v as T)}>
      <SelectTrigger aria-label={label} className="h-8 w-auto min-w-[8.5rem] text-[13px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Editable list of short strings (rules, motifs, do / don't). */
export function EditList({
  items,
  onSave,
  editable = true,
  label,
  empty = "None",
  tone,
}: {
  items: string[];
  onSave: (v: string[]) => void;
  editable?: boolean;
  label: string;
  empty?: string;
  tone?: "do" | "dont";
}) {
  const [draft, setDraft] = React.useState("");
  const add = () => {
    const v = draft.trim();
    if (!v) return;
    onSave([...items, v]);
    setDraft("");
  };
  return (
    <div>
      {items.length === 0 ? <p className="text-[13px] text-subtle">{empty}</p> : null}
      <ul className="space-y-1">
        {items.map((it, i) => (
          <li key={`${i}-${it}`} className="group flex items-start gap-2 text-[13.5px] leading-snug">
            <span className={cn("mt-[7px] size-1 flex-none rounded-full", tone === "dont" ? "bg-danger" : tone === "do" ? "bg-success" : "bg-subtle")} aria-hidden />
            <span className="min-w-0 flex-1">{it}</span>
            {editable ? (
              <button
                type="button"
                onClick={() => onSave(items.filter((_, j) => j !== i))}
                aria-label={`Remove: ${it}`}
                className="rounded-[3px] p-0.5 text-subtle opacity-0 outline-none hover:text-fg focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {editable ? (
        <div className="mt-2 flex items-center gap-1.5">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            placeholder="Add"
            aria-label={`Add to ${label}`}
            className="h-8 text-[13px]"
          />
          <button
            type="button"
            onClick={add}
            disabled={!draft.trim()}
            aria-label={`Add to ${label}`}
            className="grid size-8 flex-none place-items-center rounded-[6px] border border-border text-muted outline-none hover:bg-surface-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          >
            <Plus className="size-4" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
