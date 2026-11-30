"use client";
import * as React from "react";
import { Switch } from "@/components/ui";
import type { FormatBeat, FormatSpec } from "@/lib/director/format";
import { cn } from "@/lib/utils";
import { EditList, EditNumber, EditSelect, EditText } from "./editable";
import { BeatStrip, clock, fmtSec } from "./format-parts";

type Patch = (p: Partial<FormatSpec>) => void;

function Card({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-[6px] border border-border bg-surface", className)} aria-label={title}>
      <h3 className="border-b border-border px-4 py-2.5 text-[13.5px] font-semibold">{title}</h3>
      <div className="space-y-3 p-4">{children}</div>
    </section>
  );
}

function Row({ label, children, htmlFor }: { label: string; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[7.5rem_1fr] sm:gap-3">
      <span id={htmlFor} className="pt-0.5 text-[12.5px] text-subtle">
        {label}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

const POV = [
  { value: "first", label: "First person" },
  { value: "second", label: "Second person" },
  { value: "third", label: "Third person" },
  { value: "none", label: "None" },
] as const;
const DENSITY = [
  { value: "none", label: "None" },
  { value: "sparse", label: "Sparse" },
  { value: "moderate", label: "Moderate" },
  { value: "heavy", label: "Heavy" },
] as const;
const INTENSITY = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
] as const;
const POSITION = [
  { value: "top", label: "Top" },
  { value: "middle", label: "Middle" },
  { value: "bottom", label: "Bottom" },
] as const;

export function SpecView({ spec, editable, onPatch }: { spec: FormatSpec; editable: boolean; onPatch: Patch }) {
  const [beatIdx, setBeatIdx] = React.useState<number | null>(0);
  const total = spec.length.typicalSec;
  const beats = spec.structure.beats;
  const beat = beatIdx !== null ? beats[beatIdx] : undefined;

  const setBeat = (i: number, part: Partial<FormatBeat>) =>
    onPatch({ structure: { beats: beats.map((b, j) => (j === i ? { ...b, ...part } : b)) } });

  return (
    <div className="space-y-1">
      {/* Structure */}
      <Card title="Structure">
        <div className="space-y-2">
          <BeatStrip beats={beats} selected={beatIdx} onSelect={setBeatIdx} />
          <div className="t-data flex justify-between text-[11.5px] text-subtle" aria-hidden>
            <span>0:00</span>
            <span>{clock(total / 2)}</span>
            <span>{clock(total)}</span>
          </div>
        </div>
        <ol className="divide-y divide-border rounded-[6px] border border-border">
          {beats.map((b, i) => (
            <li key={i}>
              <button
                type="button"
                onClick={() => setBeatIdx(i)}
                aria-current={beatIdx === i}
                className={cn(
                  "grid w-full grid-cols-[5.5rem_1fr] gap-3 px-3 py-2 text-left outline-none transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  beatIdx === i && "bg-surface-2",
                )}
              >
                <span className="t-data pt-0.5 text-[12px] text-subtle">
                  {clock((b.startPct / 100) * total)} to {clock((b.endPct / 100) * total)}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-medium">{b.name}</span>
                  <span className="block truncate text-[12.5px] text-muted">{b.purpose}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        {beat && beatIdx !== null ? (
          <div className="space-y-3 rounded-[6px] border border-ring/40 bg-background p-3">
            <Row label="Beat">
              <EditText label="beat name" value={beat.name} editable={editable} onSave={(v) => v && setBeat(beatIdx, { name: v })} />
            </Row>
            <Row label="Purpose">
              <EditText label="beat purpose" multiline value={beat.purpose} editable={editable} onSave={(v) => setBeat(beatIdx, { purpose: v })} />
            </Row>
            <Row label="How it plays">
              <EditText label="beat notes" multiline value={beat.notes ?? ""} editable={editable} placeholder="Add notes" onSave={(v) => setBeat(beatIdx, { notes: v })} />
            </Row>
            <Row label="Runs from">
              <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <EditNumber label="Beat start percent" value={Math.round(beat.startPct)} min={0} max={100} suffix="%" editable={editable} onSave={(v) => setBeat(beatIdx, { startPct: v, endPct: Math.max(v, beat.endPct) })} />
                <EditNumber label="Beat end percent" value={Math.round(beat.endPct)} min={0} max={100} suffix="%" editable={editable} onSave={(v) => setBeat(beatIdx, { endPct: Math.max(v, beat.startPct) })} />
              </span>
            </Row>
          </div>
        ) : null}
      </Card>

      <div className="grid gap-1 md:grid-cols-2">
        <Card title="Story">
          <Row label="Logline">
            <EditText label="logline pattern" multiline value={spec.loglinePattern} editable={editable} onSave={(v) => v && onPatch({ loglinePattern: v })} />
          </Row>
          <Row label="Genre">
            <EditText label="genre" value={spec.genre} editable={editable} onSave={(v) => v && onPatch({ genre: v })} />
          </Row>
          <Row label="Length">
            <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <EditNumber label="Typical episode length in seconds" value={spec.length.typicalSec} min={5} max={3600} suffix="s typical" editable={editable} onSave={(v) => onPatch({ length: { ...spec.length, typicalSec: v, minSec: Math.min(spec.length.minSec, v), maxSec: Math.max(spec.length.maxSec, v) } })} />
              <span className="text-[12.5px] text-subtle">
                {fmtSec(spec.length.minSec)} to {fmtSec(spec.length.maxSec)}
              </span>
            </span>
          </Row>
          <Row label="Framing">
            <span className="t-data text-[13.5px]">{spec.aspectRatio}</span>
          </Row>
          <Row label="Opens with">
            <EditText label="cold open" multiline value={spec.hooks.coldOpen} editable={editable} onSave={(v) => onPatch({ hooks: { ...spec.hooks, coldOpen: v } })} />
          </Row>
          <Row label="Ends with">
            <EditText label="end hook" multiline value={spec.hooks.endHook} editable={editable} onSave={(v) => onPatch({ hooks: { ...spec.hooks, endHook: v } })} />
          </Row>
        </Card>

        <Card title="Narration and dialogue">
          <Row label="Narrator">
            <span className="inline-flex items-center gap-2">
              <Switch checked={spec.narration.enabled} disabled={!editable} onCheckedChange={(v) => onPatch({ narration: { ...spec.narration, enabled: v } })} aria-label="Voice-over narration" />
              <span className="text-[13px] text-muted">{spec.narration.enabled ? "Voice-over carries the story" : "No voice-over"}</span>
            </span>
          </Row>
          {spec.narration.enabled ? (
            <>
              <Row label="Voice">
                <EditText label="narrator voice" multiline value={spec.narration.voice} editable={editable} onSave={(v) => onPatch({ narration: { ...spec.narration, voice: v } })} />
              </Row>
              <Row label="Point of view">
                <EditSelect label="Point of view" value={spec.narration.pov} options={[...POV]} editable={editable} onSave={(v) => onPatch({ narration: { ...spec.narration, pov: v } })} />
              </Row>
              <Row label="Tone">
                <EditText label="narration tone" value={spec.narration.tone} editable={editable} onSave={(v) => onPatch({ narration: { ...spec.narration, tone: v } })} />
              </Row>
              <Row label="Pace">
                <EditNumber label="Narration words per minute" value={Math.round(spec.narration.wpm)} min={90} max={240} suffix="words per minute" editable={editable} onSave={(v) => onPatch({ narration: { ...spec.narration, wpm: v } })} />
              </Row>
            </>
          ) : null}
          <Row label="Dialogue">
            <EditSelect label="Dialogue density" value={spec.dialogue.density} options={[...DENSITY]} editable={editable} onSave={(v) => onPatch({ dialogue: { ...spec.dialogue, density: v } })} />
          </Row>
          <Row label="Speech style">
            <EditText label="dialogue style" multiline value={spec.dialogue.style} editable={editable} onSave={(v) => onPatch({ dialogue: { ...spec.dialogue, style: v } })} />
          </Row>
        </Card>

        <Card title="Look and camera">
          <Row label="Look">
            <EditText label="look" multiline value={spec.visual.look} editable={editable} onSave={(v) => v && onPatch({ visual: { ...spec.visual, look: v } })} />
          </Row>
          <Row label="Lighting">
            <EditText label="lighting" value={spec.visual.lighting} editable={editable} onSave={(v) => onPatch({ visual: { ...spec.visual, lighting: v } })} />
          </Row>
          <Row label="Camera">
            <EditText label="camera language" multiline value={spec.visual.cameraLanguage} editable={editable} onSave={(v) => onPatch({ visual: { ...spec.visual, cameraLanguage: v } })} />
          </Row>
          <Row label="Palette">
            <Palette names={spec.visual.palette} />
          </Row>
          <Row label="Shot length">
            <EditNumber label="Average shot length in seconds" value={spec.visual.shotLengthAvgSec} min={0.8} max={20} step={0.1} suffix="s average" editable={editable} onSave={(v) => onPatch({ visual: { ...spec.visual, shotLengthAvgSec: v, shotLengthVarianceSec: Math.min(spec.visual.shotLengthVarianceSec, v) } })} />
          </Row>
          <Row label="Shot mix">
            <ShotMix mix={spec.visual.shotTypes} />
          </Row>
        </Card>

        <Card title="Editing and captions">
          <Row label="Cut rhythm">
            <EditText label="cut rhythm" multiline value={spec.editing.cutRhythm} editable={editable} onSave={(v) => onPatch({ editing: { ...spec.editing, cutRhythm: v } })} />
          </Row>
          <Row label="B-roll">
            <EditText label="b-roll" multiline value={spec.editing.bRoll} editable={editable} onSave={(v) => onPatch({ editing: { ...spec.editing, bRoll: v } })} />
          </Row>
          <Row label="Transitions">
            <p className="flex flex-wrap gap-1.5">
              {spec.editing.transitions.length ? spec.editing.transitions.map((t, i) => (
                <span key={`${t}-${i}`} className="rounded-[3px] bg-surface-2 px-1.5 py-0.5 text-[12px] capitalize">
                  {t.replace(/[_-]/g, " ")}
                </span>
              )) : <span className="text-[13px] text-subtle">Hard cuts</span>}
            </p>
          </Row>
          <Row label="Captions">
            <span className="inline-flex items-center gap-2">
              <Switch checked={spec.editing.captions.enabled} disabled={!editable} onCheckedChange={(v) => onPatch({ editing: { ...spec.editing, captions: { ...spec.editing.captions, enabled: v } } })} aria-label="Burned-in captions" />
              <span className="text-[13px] text-muted">{spec.editing.captions.enabled ? "Burned in" : "Off"}</span>
            </span>
          </Row>
          {spec.editing.captions.enabled ? (
            <>
              <Row label="Position">
                <EditSelect label="Caption position" value={spec.editing.captions.position} options={[...POSITION]} editable={editable} onSave={(v) => onPatch({ editing: { ...spec.editing, captions: { ...spec.editing.captions, position: v } } })} />
              </Row>
              <Row label="Style">
                <EditText label="caption style" value={spec.editing.captions.style} editable={editable} onSave={(v) => onPatch({ editing: { ...spec.editing, captions: { ...spec.editing.captions, style: v } } })} />
              </Row>
            </>
          ) : null}
        </Card>

        <Card title="Music">
          <Row label="Style">
            <EditText label="music style" multiline value={spec.music.style} editable={editable} onSave={(v) => onPatch({ music: { ...spec.music, style: v } })} />
          </Row>
          <Row label="Intensity">
            <EditSelect label="Music intensity" value={spec.music.intensity} options={[...INTENSITY]} editable={editable} onSave={(v) => onPatch({ music: { ...spec.music, intensity: v } })} />
          </Row>
          <Row label="Over the episode">
            <MusicCurve curve={spec.music.curve} />
          </Row>
        </Card>

        <Card title="Across episodes">
          <Row label="Cadence">
            <EditText label="episode cadence" multiline value={spec.cadence.episodeCadence} editable={editable} onSave={(v) => onPatch({ cadence: { ...spec.cadence, episodeCadence: v } })} />
          </Row>
          <Row label="Series rules">
            <EditList label="series rules" items={spec.cadence.seriesRules} editable={editable} onSave={(v) => onPatch({ cadence: { ...spec.cadence, seriesRules: v } })} />
          </Row>
          <Row label="Recurring">
            <EditList label="recurring elements" items={spec.cadence.recurringElements} editable={editable} onSave={(v) => onPatch({ cadence: { ...spec.cadence, recurringElements: v } })} />
          </Row>
        </Card>

        <Card title="Every episode does">
          <EditList label="do list" tone="do" items={spec.doList} editable={editable} onSave={(v) => onPatch({ doList: v })} />
        </Card>
        <Card title="Never does">
          <EditList label="don't list" tone="dont" items={spec.dontList} editable={editable} onSave={(v) => onPatch({ dontList: v })} />
        </Card>
      </div>
    </div>
  );
}

function Palette({ names }: { names: string[] }) {
  const [ok, setOk] = React.useState<Record<string, boolean>>({});
  React.useEffect(() => {
    const m: Record<string, boolean> = {};
    for (const n of names) m[n] = typeof CSS !== "undefined" && CSS.supports("color", n.trim().toLowerCase().replace(/\s+/g, ""));
    setOk(m);
  }, [names]);
  if (!names.length) return <span className="text-[13px] text-subtle">None</span>;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {names.map((n) => (
        <li key={n} className="inline-flex items-center gap-1.5 rounded-[3px] bg-surface-2 py-0.5 pl-1 pr-1.5 text-[12px]">
          {ok[n] ? <span className="size-3.5 rounded-[2px] border border-white/15" style={{ background: n.trim().toLowerCase().replace(/\s+/g, "") }} aria-hidden /> : <span className="w-0.5" />}
          {n}
        </li>
      ))}
    </ul>
  );
}

function ShotMix({ mix }: { mix: FormatSpec["visual"]["shotTypes"] }) {
  if (!mix.length) return <span className="text-[13px] text-subtle">Not measured</span>;
  const max = Math.max(...mix.map((m) => m.pct), 1);
  return (
    <ul className="space-y-1">
      {mix.map((m) => (
        <li key={m.size} className="grid grid-cols-[6.5rem_1fr_2.5rem] items-center gap-2 text-[12.5px]">
          <span className="truncate capitalize text-muted">{m.size.replace(/[_-]/g, " ")}</span>
          <span className="h-1.5 rounded-full bg-surface-2">
            <span className="block h-full rounded-full bg-fg/70" style={{ width: `${(m.pct / max) * 100}%` }} />
          </span>
          <span className="t-data text-right text-subtle">{Math.round(m.pct)}%</span>
        </li>
      ))}
    </ul>
  );
}

function MusicCurve({ curve }: { curve: FormatSpec["music"]["curve"] }) {
  if (curve.length < 2) return <span className="text-[13px] text-subtle">Steady</span>;
  const w = 320;
  const h = 56;
  const pts = curve.map((c) => `${(c.atPct / 100) * w},${h - c.level * (h - 4) - 2}`);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-14 w-full max-w-[360px]" role="img" aria-label="Music intensity over the episode runtime" preserveAspectRatio="none">
      <polygon points={`0,${h} ${pts.join(" ")} ${w},${h}`} className="fill-fg/10" />
      <polyline points={pts.join(" ")} fill="none" className="stroke-fg/80" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
