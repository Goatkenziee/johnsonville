"use client";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Film, ImageIcon } from "lucide-react";
import { api, qk } from "@/lib/api/client";
import type { StyleDTO } from "@/lib/director/styles";
import { Skeleton } from "@/components/ui";
import { cn } from "@/lib/utils";

export const STYLE_CATEGORY_LABEL: Record<StyleDTO["category"], string> = {
  narrated: "Narrated",
  animation: "Animation",
  live_action: "Live action",
  social: "Social",
  music: "Music",
  kids: "Kids",
};

/** All visual styles (public, cached). */
export function useStyles() {
  return useQuery({ queryKey: qk.styles, queryFn: () => api.styles().then((r) => r.styles), staleTime: 5 * 60_000 });
}

export function styleName(styles: StyleDTO[] | undefined, id: string | null | undefined): string | null {
  if (!id) return null;
  return styles?.find((s) => s.id === id)?.name ?? id;
}

function StyleCard({ style, selected, onSelect, compact }: { style: StyleDTO; selected: boolean; onSelect: () => void; compact?: boolean }) {
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const [hover, setHover] = React.useState(false);
  const isVideo = !!style.previewUrl && /\.(mp4|webm|mov)(\?|$)/i.test(style.previewUrl.split("#")[0]);
  const isImage = !!style.previewUrl && !isVideo;
  React.useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (hover) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [hover]);

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-[6px] border bg-surface text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "border-grade" : "border-border hover:border-border-strong",
      )}
    >
      <div className={cn("relative w-full overflow-hidden bg-background", style.aspectRatio === "9:16" ? "aspect-[4/5]" : "aspect-video")}>
        {isVideo ? (
          <video
            ref={videoRef}
            src={style.previewUrl ?? undefined}
            muted
            loop
            playsInline
            preload="metadata"
            aria-hidden
            className="size-full object-cover"
          />
        ) : isImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={style.previewUrl ?? ""} alt="" loading="lazy" className="size-full object-cover" />
        ) : (
          <div className="flex size-full flex-col justify-between bg-surface-2 p-2.5">
            <span className="t-title line-clamp-3 text-[14px] leading-[1.15] text-fg" style={{ fontStretch: "112%" }}>
              {style.name.split(" — ")[0]}
            </span>
            <span className="text-[11px] text-subtle">Preview not rendered yet</span>
          </div>
        )}
        <span className="absolute left-1.5 top-1.5 inline-flex h-5 items-center gap-1 rounded-[3px] bg-black/70 px-1.5 text-[10.5px] font-medium text-fg">
          {style.pipeline.mode === "stills" ? <ImageIcon className="size-3" aria-hidden /> : <Film className="size-3" aria-hidden />}
          {style.pipeline.mode === "stills" ? "Stills" : "Video"}
        </span>
        {selected ? (
          <span className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-grade text-grade-fg">
            <Check className="size-3" aria-hidden />
          </span>
        ) : null}
      </div>
      <div className="px-2.5 py-2">
        <div className="truncate text-[13px] font-medium text-fg">{style.name.split(" — ")[0]}</div>
        {compact ? null : <div className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted">{style.description}</div>}
      </div>
    </button>
  );
}

/**
 * Visual style cards with the style's real preview (hover plays). Without a rendered preview a
 * card is a clean typographic tile. `value` is a style id; `null`/"" means the Director chooses.
 */
export function StylePicker({
  value,
  onChange,
  allowAuto = false,
  compact = false,
  className,
  "aria-label": ariaLabel = "Visual style",
}: {
  value: string | null | undefined;
  onChange: (id: string | null) => void;
  /** Show a "Director chooses" option that clears the selection. */
  allowAuto?: boolean;
  compact?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const q = useStyles();
  const [cat, setCat] = React.useState<StyleDTO["category"] | "all">("all");
  const styles = React.useMemo(() => q.data ?? [], [q.data]);
  const cats = React.useMemo(() => Array.from(new Set(styles.map((s) => s.category))), [styles]);
  const shown = cat === "all" ? styles : styles.filter((s) => s.category === cat);

  if (q.isPending) {
    return (
      <div className={cn("grid grid-cols-2 gap-1 sm:grid-cols-3", className)}>
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="aspect-[4/3] rounded-[6px]" />
        ))}
      </div>
    );
  }
  if (q.isError || styles.length === 0) {
    return <p className={cn("rounded-[6px] border border-border bg-surface px-3 py-3 text-sm text-muted", className)}>Styles could not be loaded. The Director will choose a look for you.</p>;
  }

  return (
    <div className={cn("space-y-2.5", className)}>
      {cats.length > 1 ? (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Style category">
          {(["all", ...cats] as const).map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={cat === c}
              onClick={() => setCat(c)}
              className={cn(
                "h-7 rounded-full border px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                cat === c ? "border-grade bg-grade/10 text-fg" : "border-border text-muted hover:text-fg",
              )}
            >
              {c === "all" ? "All" : STYLE_CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
      ) : null}
      <div role="radiogroup" aria-label={ariaLabel} className={cn("grid gap-1", compact ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2 md:grid-cols-3")}>
        {allowAuto ? (
          <button
            type="button"
            role="radio"
            aria-checked={!value}
            onClick={() => onChange(null)}
            className={cn(
              "flex min-h-24 flex-col justify-end rounded-[6px] border bg-surface p-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              !value ? "border-grade" : "border-border hover:border-border-strong",
            )}
          >
            <span className="text-[13px] font-medium text-fg">Director chooses</span>
            <span className="mt-0.5 text-xs text-muted">Picks a look that fits the story.</span>
          </button>
        ) : null}
        {shown.map((s) => (
          <StyleCard key={s.id} style={s} selected={value === s.id} onSelect={() => onChange(s.id)} compact={compact} />
        ))}
      </div>
    </div>
  );
}
