"use client";
import * as React from "react";
import Link from "next/link";
import { Clapperboard } from "lucide-react";
import type { AssetDTO } from "@/lib/api/types";
import { TRANSITIONS, type Clip, type Timeline, type Track } from "@/lib/timeline/schema";
import { Input, Label, Segmented, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Slider, Switch, Textarea, Button } from "@/components/ui";
import { findClip, mapClip } from "./model";

type Patch = Record<string, unknown>;

function Row({ label, value, children }: { label: string; value?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between text-[12.5px]">
        <Label className="text-muted">{label}</Label>
        {value !== undefined ? <span className="t-data text-fg">{value}</span> : null}
      </div>
      {children}
    </div>
  );
}

function Num({ label, value, min, max, step, onChange, fmt }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt?: (v: number) => string }) {
  return (
    <Row label={label} value={fmt ? fmt(value) : value.toFixed(2)}>
      <Slider aria-label={label} min={min} max={max} step={step} value={[value]} onValueChange={([v]) => onChange(v)} />
    </Row>
  );
}

export function Inspector({
  timeline,
  assets,
  selectedId,
  productionId,
  onEdit,
  onToggleTrack,
}: {
  timeline: Timeline;
  assets: Record<string, AssetDTO>;
  selectedId: string | null;
  productionId: string | null;
  /** key coalesces rapid edits (slider drags) into one undo step. */
  onEdit: (fn: (t: Timeline) => Timeline, key?: string) => void;
  onToggleTrack: (trackId: string, key: "muted" | "locked") => void;
}) {
  const sel = findClip(timeline, selectedId);
  if (!sel) return <TrackList tracks={timeline.tracks} onToggle={onToggleTrack} />;
  const { clip, track } = sel;
  const patch = (p: Patch) => onEdit((t) => mapClip(t, clip.id, (c) => ({ ...c, ...p }) as Clip), `${clip.id}:${Object.keys(p).join()}`);
  const setColor = (k: string, v: number) => patch({ color: { ...(("color" in clip && clip.color) || {}), [k]: v } });
  const asset = "assetId" in clip ? assets[clip.assetId] : undefined;
  const pct = (v: number) => `${Math.round(v * 100)}%`;

  return (
    <div className="space-y-4 p-4">
      <div>
        <div className="text-[13px] font-semibold capitalize text-fg">{clip.type} clip</div>
        <div className="truncate text-xs text-muted">{asset?.title ?? clip.label ?? track.name}</div>
      </div>

      {clip.type === "video" ? (
        <>
          <Num label="Volume" value={clip.volume} min={0} max={2} step={0.05} onChange={(v) => patch({ volume: v })} fmt={pct} />
          <Num label="Speed" value={clip.speed} min={0.25} max={4} step={0.05} onChange={(v) => patch({ speed: v })} fmt={(v) => `${v.toFixed(2)}x`} />
          <Row label="Use the clip's own sound">
            <Switch checked={clip.useSourceAudio} onCheckedChange={(v) => patch({ useSourceAudio: v })} aria-label="Use the clip's own sound" />
          </Row>
        </>
      ) : null}
      {clip.type === "video" || clip.type === "image" ? (
        <>
          <Row label="Fit">
            <Segmented<"cover" | "contain"> aria-label="Fit" size="sm" value={clip.fit} onValueChange={(v) => patch({ fit: v })} options={[{ value: "cover", label: "Fill" }, { value: "contain", label: "Fit" }]} />
          </Row>
          {clip.type === "image" ? (
            <Row label="Motion">
              <Select value={clip.motion} onValueChange={(v) => patch({ motion: v })}>
                <SelectTrigger aria-label="Motion"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["none", "zoom_in", "zoom_out", "pan_left", "pan_right", "pan_up", "pan_down"].map((m) => (
                    <SelectItem key={m} value={m}>{m.replace("_", " ")}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Row>
          ) : null}
          <Row label="Transition in">
            <Select value={clip.transitionIn?.type ?? "cut"} onValueChange={(v) => patch({ transitionIn: v === "cut" ? undefined : { type: v, durationMs: clip.transitionIn?.durationMs ?? 500 } })}>
              <SelectTrigger aria-label="Transition"><SelectValue /></SelectTrigger>
              <SelectContent>
                {TRANSITIONS.map((tr) => (
                  <SelectItem key={tr} value={tr}>{tr}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          {clip.transitionIn && clip.transitionIn.type !== "cut" ? (
            <Num label="Transition length" value={clip.transitionIn.durationMs} min={0} max={5000} step={50} onChange={(v) => patch({ transitionIn: { ...clip.transitionIn, durationMs: Math.round(v) } })} fmt={(v) => `${(v / 1000).toFixed(2)} s`} />
          ) : null}
          <div className="border-t border-border pt-4 text-[12.5px] font-semibold text-fg">Color</div>
          <Num label="Brightness" value={clip.color?.brightness ?? 0} min={-1} max={1} step={0.02} onChange={(v) => setColor("brightness", v)} />
          <Num label="Contrast" value={clip.color?.contrast ?? 1} min={0} max={3} step={0.02} onChange={(v) => setColor("contrast", v)} />
          <Num label="Saturation" value={clip.color?.saturation ?? 1} min={0} max={3} step={0.02} onChange={(v) => setColor("saturation", v)} />
          <Num label="Temperature" value={clip.color?.temperature ?? 0} min={-1} max={1} step={0.02} onChange={(v) => setColor("temperature", v)} />
          <Button variant="ghost" size="xs" onClick={() => patch({ color: undefined })}>Reset color</Button>
        </>
      ) : null}

      {clip.type === "audio" ? (
        <>
          <Num label="Volume" value={clip.volume} min={0} max={2} step={0.05} onChange={(v) => patch({ volume: v })} fmt={pct} />
          <Num label="Fade in" value={clip.fadeInMs} min={0} max={5000} step={50} onChange={(v) => patch({ fadeInMs: Math.round(v) })} fmt={(v) => `${(v / 1000).toFixed(2)} s`} />
          <Num label="Fade out" value={clip.fadeOutMs} min={0} max={5000} step={50} onChange={(v) => patch({ fadeOutMs: Math.round(v) })} fmt={(v) => `${(v / 1000).toFixed(2)} s`} />
        </>
      ) : null}

      {clip.type === "subtitle" || clip.type === "text" ? (
        <>
          <Row label="Text">
            <Textarea aria-label="Text" rows={3} value={clip.text} onChange={(e) => patch({ text: e.target.value })} />
          </Row>
          {clip.type === "subtitle" ? (
            <Row label="Speaker">
              <Input aria-label="Speaker" value={clip.speaker ?? ""} onChange={(e) => patch({ speaker: e.target.value || undefined })} />
            </Row>
          ) : (
            <>
              <Row label="Style">
                <Select value={clip.style} onValueChange={(v) => patch({ style: v })}>
                  <SelectTrigger aria-label="Style"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["title", "subtitle-card", "lower-third", "credits", "chapter"].map((s) => (
                      <SelectItem key={s} value={s}>{s.replace("-", " ")}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Row>
              <Row label="Position">
                <Select value={clip.position} onValueChange={(v) => patch({ position: v })}>
                  <SelectTrigger aria-label="Position"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["center", "top", "bottom", "lower-left"].map((s) => (
                      <SelectItem key={s} value={s}>{s.replace("-", " ")}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Row>
            </>
          )}
        </>
      ) : null}

      {clip.shotId && productionId ? (
        <Button variant="outline" size="sm" asChild className="w-full">
          <Link href={`/app/director/${productionId}`}>
            <Clapperboard /> Reshoot in the studio
          </Link>
        </Button>
      ) : null}
    </div>
  );
}

function TrackList({ tracks, onToggle }: { tracks: Track[]; onToggle: (id: string, k: "muted" | "locked") => void }) {
  return (
    <div className="space-y-3 p-4">
      <div>
        <div className="text-[13px] font-semibold text-fg">Tracks</div>
        <p className="text-xs text-muted">Select a clip to edit it. Click the timeline to move the playhead.</p>
      </div>
      <ul className="divide-y divide-border rounded-md border border-border">
        {tracks.map((t) => (
          <li key={t.id} className="flex items-center gap-2 px-3 py-2 text-[13px]">
            <span className="min-w-0 flex-1 truncate">{t.name}</span>
            <label className="flex items-center gap-1.5 text-xs text-muted">
              Locked <Switch checked={t.locked} onCheckedChange={() => onToggle(t.id, "locked")} aria-label={`Lock ${t.name}`} />
            </label>
            {t.type === "audio" ? (
              <label className="flex items-center gap-1.5 text-xs text-muted">
                Muted <Switch checked={t.muted} onCheckedChange={() => onToggle(t.id, "muted")} aria-label={`Mute ${t.name}`} />
              </label>
            ) : null}
          </li>
        ))}
      </ul>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted">
        <dt>Size</dt><dd className="text-fg">—</dd>
      </dl>
    </div>
  );
}
