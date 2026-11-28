"use client";
/**
 * PromptBox (alias ScriptBox): the Archivo "what happens in the shot" field.
 *
 * - `@Name` mentions of your characters render as Daylight cast pills (a mirror layer under a
 *   transparent-text textarea keeps the caret, selection and native editing intact; pills only
 *   change colour/background, never metrics, so the text never shifts).
 * - Typing `@` opens a cast list (arrow keys + Enter / Tab). Characters come from
 *   `api.characters()`; when that endpoint isn't available the box simply has no cast.
 * - Footer: "Cast or place", "Rewrite: Precise / Off" (params.enhancePrompt) and a char counter.
 *
 *   <ScriptBox value={s.prompt} onChange={(v) => c.set({ prompt: v })} onCastChange={c.setCharacterIds} ... />
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { AtSign, Check, ChevronDown } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Tooltip } from "@/components/ui";
import { api, qk } from "@/lib/api/client";
import type { CharacterDTO } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { PROMPT_LIMIT } from "./use-composer";

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Character handle used after "@": the name without spaces. */
export function castHandle(c: Pick<CharacterDTO, "name">): string {
  return c.name.trim().replace(/\s+/g, "");
}

/** Split a prompt into text / mention segments for rendering (slate rows reuse this). */
export function splitMentions(text: string, cast: Array<Pick<CharacterDTO, "id" | "name">>): Array<{ text: string; castId?: string }> {
  if (!cast.length || !text.includes("@")) return [{ text }];
  const handles = cast.map((c) => ({ id: c.id, h: castHandle(c) })).filter((c) => c.h).sort((a, b) => b.h.length - a.h.length);
  if (!handles.length) return [{ text }];
  const re = new RegExp(`@(${handles.map((c) => escapeRe(c.h)).join("|")})(?![\\w])`, "gi");
  const out: Array<{ text: string; castId?: string }> = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push({ text: text.slice(last, idx) });
    const hit = handles.find((c) => c.h.toLowerCase() === m[1]!.toLowerCase());
    out.push({ text: m[0], castId: hit?.id });
    last = idx + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Shared cast query (graceful: an unavailable endpoint yields an empty cast). */
export function useCast() {
  return useQuery({
    queryKey: qk.characters,
    queryFn: async () => {
      try {
        return await api.characters();
      } catch {
        return [] as CharacterDTO[];
      }
    },
    staleTime: 60_000,
  });
}

export interface ScriptBoxProps {
  value: string;
  onChange: (v: string) => void;
  /** Called with the character ids mentioned in the text. */
  onCastChange?: (ids: string[]) => void;
  enhance?: boolean;
  onEnhanceChange?: (on: boolean) => void;
  /** Hide the enhance toggle (tools that don't support rewriting). */
  showEnhance?: boolean;
  placeholder?: string;
  id?: string;
  labelledBy?: string;
  limit?: number;
  /** Clamp to 2 lines (mobile dock). */
  compact?: boolean;
  minRows?: number;
  onSubmitShortcut?: () => void;
  className?: string;
}

export const ScriptBox = React.forwardRef<HTMLTextAreaElement, ScriptBoxProps>(function ScriptBox(
  {
    value,
    onChange,
    onCastChange,
    enhance = false,
    onEnhanceChange,
    showEnhance = true,
    placeholder = "Describe the shot: who is in it, what they do, the light, the sound.",
    id,
    labelledBy,
    limit = PROMPT_LIMIT,
    compact,
    minRows = 4,
    onSubmitShortcut,
    className,
  },
  forwardedRef,
) {
  const ref = React.useRef<HTMLTextAreaElement | null>(null);
  const mirror = React.useRef<HTMLDivElement>(null);
  const listId = React.useId();
  const castQ = useCast();
  const cast = React.useMemo(() => castQ.data ?? [], [castQ.data]);
  const [query, setQuery] = React.useState<{ start: number; text: string } | null>(null);
  const [active, setActive] = React.useState(0);

  const segments = React.useMemo(() => splitMentions(value, cast), [value, cast]);
  const mentioned = React.useMemo(
    () => [...new Set(segments.map((s) => s.castId).filter((x): x is string => !!x))],
    [segments],
  );
  const mentionedKey = mentioned.join(",");
  React.useEffect(() => {
    onCastChange?.(mentionedKey ? mentionedKey.split(",") : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mentionedKey]);

  const options = React.useMemo(() => {
    if (!query) return [];
    const n = query.text.toLowerCase();
    return cast.filter((c) => castHandle(c).toLowerCase().startsWith(n) || c.name.toLowerCase().includes(n)).slice(0, 6);
  }, [query, cast]);

  const detect = (el: HTMLTextAreaElement) => {
    const caret = el.selectionStart;
    const before = el.value.slice(0, caret);
    const m = /(^|\s)@([\w-]*)$/.exec(before);
    if (m && cast.length) {
      setQuery({ start: caret - m[2]!.length - 1, text: m[2]! });
      setActive(0);
    } else setQuery(null);
  };

  const insert = (c: CharacterDTO) => {
    const el = ref.current;
    if (!el || !query) return;
    const end = el.selectionStart;
    const handle = `@${castHandle(c)} `;
    const next = value.slice(0, query.start) + handle + value.slice(end);
    onChange(next);
    setQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      const pos = query.start + handle.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const startMention = () => {
    const el = ref.current;
    if (!el) return;
    const pos = el.selectionStart ?? value.length;
    const pre = value.slice(0, pos);
    const add = (pre && !/\s$/.test(pre) ? " " : "") + "@";
    onChange(pre + add + value.slice(pos));
    requestAnimationFrame(() => {
      el.focus();
      const p = pos + add.length;
      el.setSelectionRange(p, p);
      setQuery({ start: p - 1, text: "" });
      setActive(0);
    });
  };

  const syncScroll = () => {
    if (mirror.current && ref.current) mirror.current.scrollTop = ref.current.scrollTop;
  };

  const over = value.length > limit;
  const textCls = "whitespace-pre-wrap break-words font-sans text-[14.5px] leading-[1.55] [overflow-wrap:anywhere]";

  return (
    <div
      className={cn(
        "relative rounded-[6px] border border-border-strong bg-background px-3.5 pb-2.5 pt-[11px] transition-colors focus-within:border-grade",
        over && "border-danger focus-within:border-danger",
        className,
      )}
    >
      <div className="relative">
        <div ref={mirror} aria-hidden className={cn(textCls, "pointer-events-none absolute inset-0 overflow-hidden text-fg")}>
          {segments.map((s, i) =>
            s.castId ? (
              <span key={i} className="rounded-[3px] bg-[var(--daylight-soft)] text-grade shadow-[0_0_0_2px_var(--daylight-soft)]">
                {s.text}
              </span>
            ) : (
              <span key={i}>{s.text}</span>
            ),
          )}
          {/* keeps the mirror's last line height when the text ends in a newline */}
          {"​"}
        </div>
        <textarea
          ref={(el) => {
            ref.current = el;
            if (typeof forwardedRef === "function") forwardedRef(el);
            else if (forwardedRef) forwardedRef.current = el;
          }}
          id={id}
          aria-labelledby={labelledBy}
          aria-invalid={over || undefined}
          aria-autocomplete={cast.length ? "list" : undefined}
          aria-controls={query && options.length ? listId : undefined}
          aria-expanded={query ? options.length > 0 : undefined}
          aria-activedescendant={query && options[active] ? `${listId}-${options[active]!.id}` : undefined}
          rows={compact ? 2 : minRows}
          value={value}
          placeholder={placeholder}
          spellCheck
          onChange={(e) => {
            onChange(e.target.value);
            detect(e.target);
          }}
          onClick={(e) => detect(e.currentTarget)}
          onScroll={syncScroll}
          onBlur={() => setTimeout(() => setQuery(null), 120)}
          onKeyDown={(e) => {
            if (query && options.length) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => (a + 1) % options.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => (a - 1 + options.length) % options.length);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                insert(options[active]!);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setQuery(null);
                return;
              }
            }
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && onSubmitShortcut) {
              e.preventDefault();
              onSubmitShortcut();
            }
          }}
          className={cn(
            textCls,
            "relative block w-full resize-none bg-transparent text-transparent caret-fg outline-none placeholder:text-subtle selection:bg-grade/35 focus-visible:outline-none",
            compact ? "max-h-[3em]" : "min-h-[84px] [field-sizing:content] max-h-[40vh]",
          )}
        />
      </div>

      {query && options.length ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Cast"
          className="absolute left-3 right-3 top-full z-30 mt-1 overflow-hidden rounded-[4px] border border-border-strong bg-elevated p-1 shadow-panel"
        >
          {options.map((c, i) => (
            <li
              key={c.id}
              id={`${listId}-${c.id}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                insert(c);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn("flex cursor-pointer items-center gap-2.5 rounded-[3px] px-2 py-1.5 text-sm", i === active && "bg-elevated-2")}
            >
              <CastFace c={c} />
              <span className="font-semibold">{c.name}</span>
              <span className="truncate text-xs text-subtle">{c.description}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {!compact ? (
        <div className="mt-2.5 flex items-center gap-2 font-sans">
          <Tooltip content={!cast.length ? (castQ.isLoading ? "Loading your cast" : "Add characters to mention them here") : null}>
            <span>
              <MiniButton onClick={startMention} disabled={!cast.length} aria-label="Cast or place: mention a character">
                <AtSign aria-hidden />
                Cast or place
              </MiniButton>
            </span>
          </Tooltip>
          {showEnhance && onEnhanceChange ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <MiniButton aria-label={`Rewrite: ${enhance ? "Precise" : "Off"}. Change`}>
                  Rewrite: <b className="font-semibold text-fg">{enhance ? "Precise" : "Off"}</b>
                  <ChevronDown aria-hidden />
                </MiniButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                <DropdownMenuItem onSelect={() => onEnhanceChange(true)} className="items-start">
                  <Check className={cn("mt-0.5", enhance ? "opacity-100" : "opacity-0")} aria-hidden />
                  <span>
                    <span className="block font-semibold">Precise</span>
                    <span className="block text-xs text-muted">Tighten the wording for the model before shooting.</span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onEnhanceChange(false)} className="items-start">
                  <Check className={cn("mt-0.5", !enhance ? "opacity-100" : "opacity-0")} aria-hidden />
                  <span>
                    <span className="block font-semibold">Off</span>
                    <span className="block text-xs text-muted">Send your words exactly as written.</span>
                  </span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          <span className={cn("t-data ml-auto text-xs", over ? "text-danger" : "text-subtle")} aria-live="polite">
            {value.length.toLocaleString("en-US")} / {limit.toLocaleString("en-US")}
          </span>
        </div>
      ) : null}
    </div>
  );
});

export const MiniButton = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>(
  ({ className, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      className={cn(
        "inline-flex h-[26px] items-center gap-[5px] rounded-[6px] border border-border-strong px-2 text-xs font-[560] text-muted transition-colors hover:border-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5",
        className,
      )}
      {...props}
    />
  ),
);
MiniButton.displayName = "MiniButton";

export function CastFace({ c, size = 20 }: { c: Pick<CharacterDTO, "name" | "sheet" | "references">; size?: number }) {
  const src = c.sheet?.thumbnailUrl ?? c.references[0]?.thumbnailUrl ?? c.references[0]?.url ?? null;
  return (
    <span className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-2 text-[10px] font-semibold text-muted" style={{ width: size, height: size }}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        c.name.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

/** Prompt rendered read-only with cast pills (slate rows, lightbox). */
export function ScriptText({ text, className }: { text: string; className?: string }) {
  const castQ = useCast();
  const segs = splitMentions(text, castQ.data ?? []);
  return (
    <p className={cn("text-[14px] leading-[1.5] text-fg", className)}>
      {segs.map((s, i) =>
        s.castId ? (
          <span key={i} className="mr-0.5 inline-flex h-5 items-center rounded-full bg-[var(--daylight-soft)] px-2 align-[1px] text-xs font-semibold text-grade">
            {s.text.slice(1)}
          </span>
        ) : (
          <React.Fragment key={i}>{s.text}</React.Fragment>
        ),
      )}
    </p>
  );
}

/** Preferred name for the prompt field (Revision 2: Archivo, not Courier). */
export const PromptBox = ScriptBox;
export type PromptBoxProps = ScriptBoxProps;
/** Read-only prompt with cast pills. */
export const PromptText = ScriptText;
