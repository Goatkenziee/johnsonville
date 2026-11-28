"use client";
import * as React from "react";
import { cn } from "@/lib/utils";
import { BRAND } from "@/lib/brand";

/**
 * The Print — the signature element (docs/design/DESIGN_SYSTEM.md §5).
 * A take is film until it is printed:
 *   queued     raw stock (orange mask base, perforations, edge print)
 *   developing colour negative with a tungsten printing slit at `progress`
 *   printed    clean positive; hover plays video when `videoSrc` is set
 *   ng         fogged by a light leak, never billed
 */
export type PrintState = "queued" | "developing" | "printed" | "ng";

export interface PrintFrameProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  state: PrintState;
  /** 0..1, used while developing. */
  progress?: number;
  /** Still image: poster / thumbnail / start frame. Used for both negative and positive plates. */
  imageSrc?: string | null;
  /** Video to play on hover (printed state). */
  videoSrc?: string | null;
  /** CSS aspect ratio, e.g. "16 / 9". Defaults to 16 / 9. */
  aspect?: string;
  /** Edge print text (take metadata). */
  edge?: string;
  /** Chip on the frame, e.g. "Developing 65%" or "Queued, 2nd in line". */
  label?: React.ReactNode;
  /** Duration badge for printed video, e.g. "0:05". */
  badge?: React.ReactNode;
  alt?: string;
  /** Autoplay muted loop instead of hover-to-play (e.g. the live player preview). */
  autoPlay?: boolean;
  /** Overlay slot (hover tools). */
  overlay?: React.ReactNode;
  grain?: boolean;
}

export function edgePrint(parts: Array<string | number | null | undefined>): string {
  const body = parts.filter((p) => p !== null && p !== undefined && p !== "").join("  ");
  return `${BRAND.stockCode}  ${body}`.toUpperCase();
}

export function PrintFrame({
  state,
  progress = 0,
  imageSrc,
  videoSrc,
  aspect = "16 / 9",
  edge,
  label,
  badge,
  alt = "",
  autoPlay = false,
  overlay,
  grain = true,
  className,
  style,
  onMouseEnter,
  onMouseLeave,
  ...rest
}: PrintFrameProps) {
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const [hovering, setHovering] = React.useState(false);
  const p = state === "developing" ? Math.round(Math.max(0.02, Math.min(0.98, progress)) * 100) : state === "queued" ? 0 : 100;
  const showVideo = state === "printed" && !!videoSrc && (autoPlay || hovering);

  React.useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (showVideo) {
      v.currentTime = 0;
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [showVideo]);

  return (
    <div
      className={cn(
        "print group/print w-full select-none",
        state === "queued" && "is-queued",
        state === "developing" && "is-developing",
        state === "printed" && "is-printed",
        state === "ng" && "is-ng",
        className,
      )}
      style={{ aspectRatio: aspect, ["--p" as string]: p, ...style }}
      onMouseEnter={(e) => {
        setHovering(true);
        onMouseEnter?.(e);
      }}
      onMouseLeave={(e) => {
        setHovering(false);
        onMouseLeave?.(e);
      }}
      {...rest}
    >
      {state !== "queued" && (
        <>
          <div className="plate pos">
            {imageSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imageSrc} alt={alt} loading="lazy" draggable={false} />
            ) : (
              <div className="h-full w-full bg-surface" />
            )}
            {videoSrc && state === "printed" ? (
              <video
                ref={videoRef}
                src={videoSrc}
                muted
                loop
                playsInline
                preload="none"
                className={cn("absolute inset-0 transition-opacity duration-200", showVideo ? "opacity-100" : "opacity-0")}
              />
            ) : null}
          </div>
          {state === "developing" && (
            <div className="plate neg" aria-hidden>
              {imageSrc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageSrc} alt="" loading="lazy" draggable={false} />
              ) : (
                <div className="h-full w-full bg-mask" />
              )}
            </div>
          )}
          <div className="slit" aria-hidden />
        </>
      )}
      {grain && state !== "printed" ? <div className="grain" aria-hidden /> : null}
      <div className="stock top" aria-hidden />
      <div className="stock bottom" aria-hidden />
      {edge ? (
        <div className="edge" aria-hidden>
          {edge}&nbsp;&nbsp;&nbsp;&nbsp;{edge}
        </div>
      ) : null}
      {label ? <div className="state">{label}</div> : null}
      {badge && state === "printed" ? (
        <div className="absolute right-2.5 top-2.5 z-[6] inline-flex h-6 items-center gap-1 rounded-[3px] bg-black/70 px-2 text-xs font-semibold t-data">
          {badge}
        </div>
      ) : null}
      {state === "ng" ? (
        <div className="absolute inset-x-2.5 bottom-2.5 z-[6] text-xs font-semibold">
          <span className="struck">Failed the check</span>
          <span className="ml-2 text-muted">not billed</span>
        </div>
      ) : null}
      {overlay ? <div className="absolute inset-0 z-[7]">{overlay}</div> : null}
    </div>
  );
}

/** Grease-pencil circle around a label ("Take 2"), white = Director, Daylight = you. */
export function Circled({ children, byYou, isNew, className }: { children: React.ReactNode; byYou?: boolean; isNew?: boolean; className?: string }) {
  return (
    <span className={cn("circled", byYou && "by-you", isNew && "is-new", className)}>
      {children}
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden>
        <path d="M8 22 C 6 8, 40 3, 62 5 S 97 14, 94 24 S 60 39, 36 37 S 3 30, 10 17" />
      </svg>
    </span>
  );
}

/** Map generation status/progress to a Print state. */
export function printStateFor(status: string, opts: { rejected?: boolean } = {}): PrintState {
  if (opts.rejected) return "ng";
  if (status === "succeeded" || status === "ready" || status === "published") return "printed";
  if (status === "failed" || status === "canceled") return "ng";
  if (status === "queued" || status === "pending") return "queued";
  return "developing";
}
