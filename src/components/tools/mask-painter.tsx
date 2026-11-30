"use client";
/**
 * MaskPainter: paint the area to change over an image. Produces a black/white PNG (white = edit)
 * at the image's own size, reported through `onChange(blob | null)`.
 */
import * as React from "react";
import { Eraser, Paintbrush, Undo2 } from "lucide-react";
import { Button, Slider } from "@/components/ui";
import type { AssetDTO } from "@/lib/api/types";
import { cn } from "@/lib/utils";

export function MaskPainter({ image, onChange, className }: { image: AssetDTO; onChange: (b: Blob | null) => void; className?: string }) {
  const view = React.useRef<HTMLCanvasElement>(null);
  const mask = React.useRef<HTMLCanvasElement | null>(null);
  const history = React.useRef<ImageData[]>([]);
  const drawing = React.useRef(false);
  const last = React.useRef<[number, number] | null>(null);
  const [size, setSize] = React.useState(48);
  const [erase, setErase] = React.useState(false);
  const [dims, setDims] = React.useState<{ w: number; h: number } | null>(null);
  const [dirty, setDirty] = React.useState(false);

  React.useEffect(() => {
    const w = image.width ?? 1024;
    const h = image.height ?? 1024;
    const k = Math.min(1, 1536 / Math.max(w, h));
    const cw = Math.round(w * k);
    const ch = Math.round(h * k);
    setDims({ w: cw, h: ch });
    const m = document.createElement("canvas");
    m.width = cw;
    m.height = ch;
    const c = m.getContext("2d")!;
    c.fillStyle = "#000";
    c.fillRect(0, 0, cw, ch);
    mask.current = m;
    history.current = [];
    setDirty(false);
    onChange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image.id]);

  const redraw = React.useCallback(() => {
    const v = view.current;
    const m = mask.current;
    if (!v || !m) return;
    const c = v.getContext("2d")!;
    c.clearRect(0, 0, v.width, v.height);
    // Show the mask as a Daylight tint where white.
    const tmp = document.createElement("canvas");
    tmp.width = v.width;
    tmp.height = v.height;
    const t = tmp.getContext("2d")!;
    t.drawImage(m, 0, 0);
    const d = t.getImageData(0, 0, tmp.width, tmp.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const on = d.data[i]! > 127;
      d.data[i] = 143;
      d.data[i + 1] = 182;
      d.data[i + 2] = 255;
      d.data[i + 3] = on ? 140 : 0;
    }
    c.putImageData(d, 0, 0);
  }, []);

  const emit = React.useCallback(() => {
    const m = mask.current;
    if (!m) return;
    const data = m.getContext("2d")!.getImageData(0, 0, m.width, m.height).data;
    let any = false;
    for (let i = 0; i < data.length; i += 16) if (data[i]! > 127) any = true;
    setDirty(any);
    if (!any) return onChange(null);
    m.toBlob((b) => onChange(b), "image/png");
  }, [onChange]);

  const pos = (e: React.PointerEvent): [number, number] => {
    const r = view.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * view.current!.width, ((e.clientY - r.top) / r.height) * view.current!.height];
  };
  const stroke = (from: [number, number], to: [number, number]) => {
    const c = mask.current!.getContext("2d")!;
    const scale = view.current!.width / view.current!.getBoundingClientRect().width;
    c.strokeStyle = erase ? "#000" : "#fff";
    c.lineWidth = size * scale;
    c.lineCap = "round";
    c.lineJoin = "round";
    c.beginPath();
    c.moveTo(...from);
    c.lineTo(...to);
    c.stroke();
    redraw();
  };

  const undo = () => {
    const snap = history.current.pop();
    if (!snap || !mask.current) return;
    mask.current.getContext("2d")!.putImageData(snap, 0, 0);
    redraw();
    emit();
  };
  const clear = () => {
    const m = mask.current;
    if (!m) return;
    const c = m.getContext("2d")!;
    history.current.push(c.getImageData(0, 0, m.width, m.height));
    c.fillStyle = "#000";
    c.fillRect(0, 0, m.width, m.height);
    redraw();
    emit();
  };

  return (
    <div className={cn("grid gap-2", className)}>
      <div className="relative overflow-hidden rounded-[6px] border border-border bg-background" style={dims ? { aspectRatio: `${dims.w} / ${dims.h}` } : undefined}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image.url} alt="Image to edit" className="absolute inset-0 size-full object-contain" draggable={false} />
        {dims ? (
          <canvas
            ref={view}
            width={dims.w}
            height={dims.h}
            aria-label="Paint over the area to change"
            className="absolute inset-0 size-full cursor-crosshair touch-none"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drawing.current = true;
              const m = mask.current!;
              history.current.push(m.getContext("2d")!.getImageData(0, 0, m.width, m.height));
              if (history.current.length > 20) history.current.shift();
              const p = pos(e);
              last.current = p;
              stroke(p, p);
            }}
            onPointerMove={(e) => {
              if (!drawing.current || !last.current) return;
              const p = pos(e);
              stroke(last.current, p);
              last.current = p;
            }}
            onPointerUp={() => {
              drawing.current = false;
              last.current = null;
              emit();
            }}
          />
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" variant={erase ? "secondary" : "subtle"} aria-pressed={!erase} onClick={() => setErase(false)}>
          <Paintbrush /> Paint
        </Button>
        <Button size="xs" variant={erase ? "subtle" : "secondary"} aria-pressed={erase} onClick={() => setErase(true)}>
          <Eraser /> Erase
        </Button>
        <label className="flex min-w-[120px] flex-1 items-center gap-2 text-xs text-subtle">
          Brush
          <Slider min={8} max={160} step={4} value={[size]} onValueChange={(v) => setSize(v[0]!)} aria-label="Brush size" className="flex-1" />
        </label>
        <Button size="xs" variant="ghost" onClick={undo} aria-label="Undo stroke">
          <Undo2 />
        </Button>
        <Button size="xs" variant="ghost" onClick={clear} disabled={!dirty}>
          Clear
        </Button>
      </div>
    </div>
  );
}
