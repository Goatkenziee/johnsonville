"use client";
/**
 * Camera moves, effects and styles: data hook, motion diagrams, tiles, the browser dialog and
 * the composer pickers built from them.
 *
 *   <CameraMoveStrip value={s.cameraMotionId} onChange={(id) => c.set({ cameraMotionId: id })} still={thumb} />
 *   <EffectPicker value={s.effectId} onChange={...} />      // video
 *   <StylePicker value={s.styleId} onChange={...} />        // image
 *
 * Tiles show real media only: the preset's preview when it has one, else the still you pass
 * (your start frame or latest take), else a quiet dark frame. The white line diagram on top says
 * what the move does and is derived from the preset id / category.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, Input } from "@/components/ui";
import { api, qk } from "@/lib/api/client";
import { presetsByKind, type Preset, type PresetKind } from "@/lib/presets";
import { cn } from "@/lib/utils";

/** Presets of one kind from the API, with the bundled catalog as instant placeholder/fallback. */
export function usePresets(kind: PresetKind) {
  const local = React.useMemo(() => presetsByKind(kind), [kind]);
  const q = useQuery({
    queryKey: qk.presets(kind),
    queryFn: () => api.presets(kind).then((r) => r.presets.filter((p) => p.kind === kind)),
    staleTime: 10 * 60_000,
    placeholderData: local,
  });
  const presets = q.data?.length ? q.data : local;
  return { presets, isError: q.isError && !presets.length };
}

/** The 8 moves shown in the composer strip, in this order when available. */
const STRIP_IDS = ["static", "dolly_in", "dolly_out", "orbit_left", "truck_right", "crane_up", "handheld", "fpv"];

// ---------------------------------------------------------------------------
// Motion diagram
// ---------------------------------------------------------------------------

type Shape =
  | "still"
  | "in"
  | "out"
  | "left"
  | "right"
  | "up"
  | "down"
  | "orbit"
  | "roll"
  | "shake"
  | "fly"
  | "time"
  | "frame"
  | "follow";

/** Which diagram a preset gets, from its id first, then its category. */
export function motionShape(p: Pick<Preset, "id" | "category">): Shape {
  const id = p.id.toLowerCase();
  const cat = p.category.toLowerCase();
  const has = (...k: string[]) => k.some((x) => id.includes(x));
  if (has("static", "auto_camera")) return "still";
  if (has("roll", "dutch")) return "roll";
  if (has("orbit", "arc", "turntable", "spin", "time_freeze", "beauty")) return "orbit";
  if (has("handheld", "wobble", "turbulence", "shake")) return "shake";
  if (has("timelapse", "hyperlapse", "slow_motion", "speed_ramp", "slow_shutter")) return "time";
  if (has("out", "pullback")) return "out";
  if (has("_in", "push", "dive", "pass_through", "vertigo", "zoom_bounce", "rack")) return "in";
  if (has("left")) return "left";
  if (has("right", "whip", "side_track", "slider")) return "right";
  if (has("up", "rise", "float")) return "up";
  if (has("down", "top_down", "overhead")) return "down";
  if (has("follow", "lead", "chase", "car_mount", "body_mount", "pov", "run")) return "follow";
  if (has("fpv", "aerial", "heli", "drone", "glide", "s_curve", "swagger")) return "fly";
  if (cat.includes("push") || cat.includes("zoom")) return "in";
  if (cat.includes("orbit")) return "orbit";
  if (cat.includes("vertical")) return "up";
  if (cat.includes("lateral")) return "right";
  if (cat.includes("aerial")) return "fly";
  if (cat.includes("time")) return "time";
  if (cat.includes("body")) return "follow";
  if (cat.includes("basic")) return "still";
  return "frame";
}

const ARROW = "M0 0 L-5 -3 M0 0 L-5 3";

/** A straight arrow with its head at (x2, y2). */
function Arrow({ x1, y1, x2, y2, s }: { x1: number; y1: number; x2: number; y2: number; s: React.SVGProps<SVGPathElement> }) {
  const a = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
  return (
    <>
      <path d={`M${x1} ${y1} L${x2} ${y2}`} {...s} />
      <path d="M0 0 L-3.2 -2.2 M0 0 L-3.2 2.2" transform={`translate(${x2} ${y2}) rotate(${a})`} {...s} />
    </>
  );
}

/** White line diagram of a camera move (overlay on tiles). Decorative: aria-hidden. */
export function MoveDiagram({ preset, className }: { preset: Pick<Preset, "id" | "category">; className?: string }) {
  const shape = motionShape(preset);
  const s = { fill: "none", stroke: "currentColor", strokeWidth: 1.25, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const frame = <rect x="22" y="12" width="20" height="12" rx="1" {...s} strokeOpacity={0.55} />;
  let body: React.ReactNode;
  switch (shape) {
    case "still":
      body = (
        <>
          {frame}
          <circle cx="32" cy="18" r="1.6" fill="currentColor" />
        </>
      );
      break;
    case "in":
    case "out": {
      const zoom = /zoom|vertigo|rack|snap/.test(preset.id);
      const inward = shape === "in";
      // Four diagonal arrows from the outer frame toward the inner one (or back out).
      const pairs: Array<[number, number, number, number]> = [
        [15, 8, 23, 13],
        [49, 8, 41, 13],
        [15, 28, 23, 23],
        [49, 28, 41, 23],
      ];
      body = (
        <>
          <rect x="12" y="6" width="40" height="24" rx="1" {...s} strokeOpacity={inward ? 0.35 : 1} strokeDasharray={zoom ? "2 2" : undefined} />
          <rect x="25" y="14" width="14" height="8" rx="1" {...s} strokeOpacity={inward ? 1 : 0.35} strokeDasharray={zoom ? "2 2" : undefined} />
          {pairs.map(([x1, y1, x2, y2], i) => (inward ? <Arrow key={i} x1={x1} y1={y1} x2={x2} y2={y2} s={s} /> : <Arrow key={i} x1={x2} y1={y2} x2={x1} y2={y1} s={s} />))}
        </>
      );
      break;
    }
    case "left":
    case "right": {
      const dir = shape === "left" ? -1 : 1;
      body = (
        <>
          {frame}
          <g transform={`translate(${32 + dir * 20} 18) scale(${dir} 1)`}>
            <path d="M-34 0 L0 0" {...s} />
            <path d={ARROW} {...s} />
          </g>
        </>
      );
      break;
    }
    case "up":
    case "down": {
      const dir = shape === "up" ? -1 : 1;
      body = (
        <>
          {frame}
          <g transform={`translate(32 ${18 + dir * 14}) rotate(${dir * 90})`}>
            <path d="M-24 0 L0 0" {...s} />
            <path d={ARROW} {...s} />
          </g>
        </>
      );
      break;
    }
    case "orbit":
      body = (
        <>
          <circle cx="32" cy="18" r="2" fill="currentColor" />
          <path d="M14 20 C 14 10, 50 10, 50 20 C 50 28, 22 29, 16 23" {...s} />
          <g transform="translate(16 23) rotate(150)">
            <path d={ARROW} {...s} />
          </g>
        </>
      );
      break;
    case "roll":
      body = (
        <>
          <g transform="rotate(-14 32 18)">{frame}</g>
          <path d="M20 8 A 13 13 0 0 1 46 12" {...s} />
          <g transform="translate(46 12) rotate(70)">
            <path d={ARROW} {...s} />
          </g>
        </>
      );
      break;
    case "shake":
      body = (
        <>
          {frame}
          <path d="M12 30 L18 26 L22 31 L28 25 L33 30 L39 26 L44 31 L50 26" {...s} />
        </>
      );
      break;
    case "fly":
      body = (
        <>
          <path d="M10 30 C 22 30, 22 8, 36 10 S 50 20, 54 8" {...s} />
          <g transform="translate(54 8) rotate(-60)">
            <path d={ARROW} {...s} />
          </g>
        </>
      );
      break;
    case "time":
      body = (
        <>
          <circle cx="32" cy="18" r="10" {...s} />
          <path d="M32 11 L32 18 L37 21" {...s} />
          <path d="M8 14 L16 14 M6 18 L16 18 M8 22 L16 22" {...s} strokeOpacity={0.6} />
        </>
      );
      break;
    case "follow":
      body = (
        <>
          <circle cx="40" cy="18" r="2.4" fill="currentColor" />
          <rect x="14" y="13" width="14" height="10" rx="1" {...s} />
          <path d="M30 18 L36 18" {...s} />
          <g transform="translate(36 18)">
            <path d={ARROW} {...s} />
          </g>
        </>
      );
      break;
    default:
      body = (
        <>
          <path d="M18 10 L18 8 L22 8 M42 8 L46 8 L46 10 M46 26 L46 28 L42 28 M22 28 L18 28 L18 26" {...s} />
          <circle cx="32" cy="18" r="1.4" fill="currentColor" />
        </>
      );
  }
  return (
    <svg viewBox="0 0 64 36" aria-hidden className={cn("text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)]", className)}>
      {body}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Tile
// ---------------------------------------------------------------------------

/** One preset tile: media (preview / still / dark frame) + diagram (camera) + name below. */
export function PresetTile({
  preset,
  selected,
  still,
  onSelect,
  size = "md",
  showCategory,
}: {
  preset: Preset;
  selected?: boolean;
  still?: string | null;
  onSelect: () => void;
  size?: "sm" | "md";
  showCategory?: boolean;
}) {
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const preview = preset.previewUrl ?? null;
  const isVideo = !!preview && /\.(mp4|webm|mov)(\?|$)/i.test(preview);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      onMouseEnter={() => void videoRef.current?.play().catch(() => {})}
      onMouseLeave={() => videoRef.current?.pause()}
      className="group/tile block w-full min-w-0 text-left focus-visible:outline-none"
    >
      <span
        className={cn(
          "relative block aspect-video overflow-hidden rounded-[6px] border bg-surface transition-colors group-focus-visible/tile:ring-2 group-focus-visible/tile:ring-ring",
          selected ? "border-grade" : "border-border group-hover/tile:border-border-strong",
        )}
      >
        {isVideo ? (
          <video ref={videoRef} src={preview!} muted loop playsInline preload="none" className="absolute inset-0 size-full object-cover" />
        ) : preview || still ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={(preview ?? still)!} alt="" loading="lazy" className="absolute inset-0 size-full object-cover opacity-70" />
        ) : null}
        {preset.kind === "camera" ? (
          <span className={cn("absolute inset-0 grid place-items-center", (preview || still) && "bg-black/25")}>
            <MoveDiagram preset={preset} className={size === "sm" ? "h-[58%] w-auto" : "h-[46%] w-auto"} />
          </span>
        ) : !preview && !still ? (
          <span className="absolute inset-0 grid place-items-center px-2 text-center text-[11px] font-medium text-subtle">{preset.category}</span>
        ) : null}
        {selected ? (
          <span className="absolute right-1.5 top-1.5 inline-flex size-4 items-center justify-center rounded-full bg-grade text-grade-fg">
            <Check className="size-3" strokeWidth={3} aria-hidden />
          </span>
        ) : null}
      </span>
      <span className={cn("mt-1.5 block truncate font-[560]", size === "sm" ? "text-[12px]" : "text-[13px]", selected ? "text-grade" : "text-muted group-hover/tile:text-fg")}>
        {preset.name}
      </span>
      {showCategory ? <span className="block truncate text-[11.5px] text-subtle">{preset.category}</span> : null}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Browser (dialog) + reusable grid
// ---------------------------------------------------------------------------

/** Search + category chips + grid. Used by the "See all" dialog and the /app/moves library. */
export function PresetGrid({
  presets,
  value,
  onSelect,
  still,
  query,
  category,
  columns = "grid-cols-3 sm:grid-cols-4",
}: {
  presets: Preset[];
  value?: string | null;
  onSelect: (p: Preset) => void;
  still?: string | null;
  query: string;
  category: string | null;
  columns?: string;
}) {
  const list = React.useMemo(() => filterPresets(presets, query, category), [presets, query, category]);
  if (!list.length) return <p className="py-14 text-center text-sm text-muted">Nothing matches. Clear the search or pick another category.</p>;
  return (
    <ul className={cn("grid gap-x-1 gap-y-3", columns)}>
      {list.map((p) => (
        <li key={p.id}>
          <PresetTile preset={p} still={still} selected={p.id === value} onSelect={() => onSelect(p)} />
        </li>
      ))}
    </ul>
  );
}

export function filterPresets(presets: Preset[], query: string, category: string | null): Preset[] {
  const n = query.trim().toLowerCase();
  return presets.filter(
    (p) =>
      (!category || p.category === category) &&
      (!n || `${p.name} ${p.category} ${p.description} ${(p.tags ?? []).join(" ")}`.toLowerCase().includes(n)),
  );
}

export function presetCategories(presets: Preset[]): string[] {
  return [...new Set(presets.map((p) => p.category))];
}

/** Category filter chips ("All" + one per category). */
export function CategoryChips({ categories, value, onChange, className }: { categories: string[]; value: string | null; onChange: (c: string | null) => void; className?: string }) {
  const all = [null, ...categories];
  return (
    <div role="group" aria-label="Categories" className={cn("flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]", className)}>
      {all.map((c) => {
        const on = c === value;
        return (
          <button
            key={c ?? "all"}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(c)}
            className={cn(
              "h-7 shrink-0 rounded-full border px-3 text-[12.5px] font-[560] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on ? "border-grade bg-[var(--daylight-soft)] text-grade" : "border-border-strong text-muted hover:text-fg",
            )}
          >
            {c ?? "All"}
          </button>
        );
      })}
    </div>
  );
}

const KIND_COPY: Record<PresetKind, { title: string; desc: string; search: string }> = {
  camera: { title: "Camera moves", desc: "How the camera travels through the shot.", search: "Search moves" },
  effect: { title: "Effects", desc: "Transformations and visual events added to the shot.", search: "Search effects" },
  style: { title: "Styles", desc: "The look of the image.", search: "Search styles" },
  transition: { title: "Transitions", desc: "How one clip hands over to the next.", search: "Search transitions" },
};

/** Full preset browser dialog for one kind. */
export function PresetBrowserDialog({
  open,
  onOpenChange,
  kind,
  value,
  onSelect,
  still,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kind: PresetKind;
  value: string | null;
  onSelect: (id: string | null) => void;
  still?: string | null;
}) {
  const { presets } = usePresets(kind);
  const [q, setQ] = React.useState("");
  const [cat, setCat] = React.useState<string | null>(null);
  const copy = KIND_COPY[kind];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" className="max-h-[88vh] grid-rows-[auto_auto_minmax(0,1fr)] gap-0 p-0">
        <div className="px-5 pt-5">
          <DialogTitle className="t-title text-[20px]">{copy.title}</DialogTitle>
          <DialogDescription className="mt-1">{copy.desc}</DialogDescription>
        </div>
        <div className="grid gap-3 border-b border-border px-5 pb-3 pt-4">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={copy.search} aria-label={copy.search} className="h-9 rounded-[6px] pl-9" />
            </div>
            {value ? (
              <button
                type="button"
                onClick={() => {
                  onSelect(null);
                  onOpenChange(false);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-border-strong px-3 text-[13px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3.5" aria-hidden /> Clear
              </button>
            ) : null}
          </div>
          <CategoryChips categories={presetCategories(presets)} value={cat} onChange={setCat} />
        </div>
        <div className="min-h-0 overflow-y-auto p-5">
          <PresetGrid
            presets={presets}
            value={value}
            still={still}
            query={q}
            category={cat}
            columns="grid-cols-2 sm:grid-cols-4 lg:grid-cols-5"
            onSelect={(p) => {
              onSelect(p.id);
              onOpenChange(false);
            }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Composer pickers
// ---------------------------------------------------------------------------

/**
 * The composer's camera move strip: 8 tiles in one scrolling row + "See all N".
 * Selecting the selected tile again clears the move.
 */
export function CameraMoveStrip({ value, onChange, still, className }: { value: string | null; onChange: (id: string | null) => void; still?: string | null; className?: string }) {
  const { presets } = usePresets("camera");
  const [open, setOpen] = React.useState(false);
  const strip = React.useMemo(() => {
    const byId = new Map(presets.map((p) => [p.id, p]));
    const picked = STRIP_IDS.map((id) => byId.get(id)).filter((p): p is Preset => !!p);
    for (const p of presets) if (picked.length < 8 && !picked.includes(p)) picked.push(p);
    const sel = value ? byId.get(value) : undefined;
    if (sel && !picked.includes(sel)) picked.splice(1, 0, sel);
    return picked.slice(0, 8);
  }, [presets, value]);
  const labelId = React.useId();
  return (
    <div className={cn("min-w-0", className)}>
      <div className="mb-2 flex items-baseline justify-between">
        <p id={labelId} className="text-[12.5px] font-semibold text-fg">
          Camera move
        </p>
        <button type="button" onClick={() => setOpen(true)} className="rounded-[4px] text-xs font-medium text-grade hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          See all {presets.length}
        </button>
      </div>
      <ul aria-labelledby={labelId} className="-mx-1 flex snap-x gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]">
        {strip.map((p) => (
          <li key={p.id} className="w-[86px] shrink-0 snap-start">
            <PresetTile preset={p} size="sm" still={still} selected={p.id === value} onSelect={() => onChange(p.id === value ? null : p.id)} />
          </li>
        ))}
      </ul>
      <PresetBrowserDialog open={open} onOpenChange={setOpen} kind="camera" value={value} onSelect={onChange} still={still} />
    </div>
  );
}

/** A labelled row that opens the browser for one preset kind (effects / styles). */
function PresetField({ kind, label, value, onChange, still }: { kind: PresetKind; label: string; value: string | null; onChange: (id: string | null) => void; still?: string | null }) {
  const { presets } = usePresets(kind);
  const [open, setOpen] = React.useState(false);
  const current = presets.find((p) => p.id === value) ?? null;
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[12.5px] font-semibold text-fg">{label}</span>
      <span className="flex min-w-0 items-center gap-1">
        {current ? (
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label={`Clear ${label.toLowerCase()}`}
            className="inline-flex size-7 items-center justify-center rounded-[6px] text-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className={cn(
            "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-[6px] border px-2.5 text-[13px] font-[560] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            current ? "border-grade text-grade" : "border-border-strong text-muted hover:text-fg",
          )}
        >
          <span className="truncate">{current?.name ?? "None"}</span>
          <ChevronDown className="size-3.5 shrink-0" aria-hidden />
        </button>
      </span>
      <PresetBrowserDialog open={open} onOpenChange={setOpen} kind={kind} value={value} onSelect={onChange} still={still} />
    </div>
  );
}

/** Video effect picker (params.effectId). */
export function EffectPicker(props: { value: string | null; onChange: (id: string | null) => void; still?: string | null }) {
  return <PresetField kind="effect" label="Effect" {...props} />;
}

/** Image style picker (params.styleId). */
export function StylePicker(props: { value: string | null; onChange: (id: string | null) => void; still?: string | null }) {
  return <PresetField kind="style" label="Style" {...props} />;
}
