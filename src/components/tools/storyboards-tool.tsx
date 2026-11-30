"use client";
/**
 * /app/storyboards: one prompt becomes a numbered board of consistent frames (image model with
 * character references). Per frame: regenerate, animate (-> /app/video) and open; the whole board
 * can go to the Director as a treatment.
 */
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clapperboard, Film, LayoutGrid, Loader2, RotateCcw } from "lucide-react";
import { Field, Seg } from "@/components/create/fields";
import { useCast } from "@/components/create/script-box";
import { Button, Textarea } from "@/components/ui";
import { PrintFrame, printStateFor } from "@/components/media/print-frame";
import { MediaLightbox } from "@/components/media/lightbox";
import { useTakeActions } from "@/components/media/take-actions";
import { api } from "@/lib/api/client";
import type { GenerationDTO } from "@/lib/api/types";
import { presetsByKind } from "@/lib/presets";
import type { GenerationParams } from "@/lib/types/generation";
import { cn } from "@/lib/utils";
import { ModelRow, Notice, ToolGenerateButton, ToolLayout, newBatchKey, useCreateGenerations, useKindModels } from "./kit";

const COUNTS = [4, 6, 8, 9] as const;
const BEATS = ["Wide establishing shot", "Medium shot of the subject", "Close-up on the key detail", "Over-the-shoulder angle", "Low angle, powerful", "Reaction close-up", "Moving shot, action peaks", "Insert detail", "Final wide, the aftermath"];
/** A new seed per call (module scope so handlers stay pure to the linter). */
function freshSeed(): number {
  return Date.now() % 1_000_000;
}
const STORE = "cp.storyboards.v1";

interface Board {
  id: string;
  prompt: string;
  style: string | null;
  frames: string[];
  createdAt: number;
}

function loadBoards(): Board[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "[]") as Board[];
  } catch {
    return [];
  }
}
function saveBoards(b: Board[]) {
  try {
    localStorage.setItem(STORE, JSON.stringify(b.slice(0, 12)));
  } catch {
    /* storage unavailable */
  }
}

export function StoryboardsTool() {
  const sp = useSearchParams();
  const router = useRouter();
  const m = useKindModels(["text-to-image"]);
  const create = useCreateGenerations();
  const cast = useCast();
  const styles = React.useMemo(() => presetsByKind("style").slice(0, 14), []);
  const [prompt, setPrompt] = React.useState(sp.get("prompt") ?? "");
  const [count, setCount] = React.useState<number>(6);
  const [styleId, setStyleId] = React.useState<string | null>(null);
  const [castIds, setCastIds] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const stored = useQuery({ queryKey: ["storyboard-boards"], queryFn: loadBoards, staleTime: Infinity });
  const [override, setBoards] = React.useState<Board[] | null>(null);
  const boards = override ?? stored.data ?? [];
  const [pickedId, setActiveId] = React.useState<string | null>(null);
  const active = boards.find((b) => b.id === pickedId) ?? boards[0] ?? null;

  const params: GenerationParams = React.useMemo(() => ({ prompt, aspectRatio: "16:9", ...(styleId ? { styleId } : {}), ...(castIds.length ? { characterIds: castIds } : {}) }), [prompt, styleId, castIds]);
  const invalid = prompt.trim().length < 8 ? "Describe the story in a sentence or two." : !m.model ? "No image model is available." : null;

  const run = async () => {
    if (!m.model) return;
    setBusy(true);
    const seed = Date.now() % 1_000_000;
    const gens = await create(
      Array.from({ length: count }, (_, i) => ({
        kind: "text-to-image" as const,
        modelId: m.model!.id,
        params: { ...params, prompt: `${prompt.trim()}. Storyboard frame ${i + 1} of ${count}: ${BEATS[i % BEATS.length]}. Consistent characters, lighting and palette across frames.`, seed, numOutputs: 1 },
        idempotencyKey: newBatchKey(`sb${i}`),
      })),
      `Generating ${count} frames`,
    );
    setBusy(false);
    if (!gens) return;
    const board: Board = { id: newBatchKey("board"), prompt: prompt.trim(), style: styleId, frames: gens.map((g) => g.id), createdAt: Date.now() };
    const next = [board, ...boards];
    setBoards(next);
    saveBoards(next);
    setActiveId(board.id);
  };

  const replaceFrame = (boardId: string, index: number, id: string) => {
    const next = boards.map((b) => (b.id === boardId ? { ...b, frames: b.frames.map((f, i) => (i === index ? id : f)) } : b));
    setBoards(next);
    saveBoards(next);
  };

  const toggleCast = (id: string) => setCastIds((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length < 4 ? [...c, id] : c));

  return (
    <ToolLayout
      title="Storyboards"
      panel={
        <>
          <ModelRow m={m} title="Image models" />
          <Field label="Story" htmlFor="sb-prompt" hint={`${prompt.length}/1200`}>
            <Textarea id="sb-prompt" rows={6} value={prompt} onChange={(e) => setPrompt(e.target.value.slice(0, 1200))} placeholder="A lighthouse keeper finds a door in the cliff and follows a stranger inside." />
          </Field>
          <Field label="Frames">
            <Seg aria-label="Frame count" value={count} onChange={setCount} options={COUNTS.map((c) => ({ value: c, label: String(c) }))} />
          </Field>
          <Field label="Characters" hint={castIds.length ? `${castIds.length} selected` : "Optional"}>
            {cast.isLoading ? (
              <p className="text-xs text-subtle">Loading cast</p>
            ) : (cast.data ?? []).length ? (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Characters">
                {cast.data!.map((c) => (
                  <button key={c.id} type="button" aria-pressed={castIds.includes(c.id)} onClick={() => toggleCast(c.id)} className={cn("h-8 rounded-full border px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", castIds.includes(c.id) ? "border-grade bg-[var(--daylight-soft)] text-grade" : "border-border-strong text-muted hover:text-fg")}>
                    {c.name}
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-subtle">
                No characters yet. <Link href="/app/characters" className="text-grade hover:underline">Create one</Link> to keep faces consistent.
              </p>
            )}
          </Field>
          <Field label="Style" hint={styleId ? undefined : "Optional"}>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Style">
              {styles.map((s) => (
                <button key={s.id} type="button" aria-pressed={styleId === s.id} onClick={() => setStyleId(styleId === s.id ? null : s.id)} className={cn("h-8 rounded-full border px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", styleId === s.id ? "border-grade bg-[var(--daylight-soft)] text-grade" : "border-border-strong text-muted hover:text-fg")}>
                  {s.name}
                </button>
              ))}
            </div>
          </Field>
          <Notice>All frames share one seed and your characters so faces and palette stay consistent.</Notice>
        </>
      }
      footer={<ToolGenerateButton label={`Generate ${count} frames`} icon={LayoutGrid} kind="text-to-image" model={m.model} params={params} count={count} invalidReason={invalid} busy={busy} onClick={() => void run()} />}
      results={
        <Board
          boards={boards}
          active={active}
          onSelect={setActiveId}
          onReplace={replaceFrame}
          onDirector={(b) => router.push(`/app/director/new?prompt=${encodeURIComponent(`${b.prompt}\n\nStoryboard beats:\n${b.frames.map((_, i) => `${i + 1}. ${BEATS[i % BEATS.length]}`).join("\n")}`)}`)}
        />
      }
    />
  );
}

function Board({ boards, active, onSelect, onReplace, onDirector }: { boards: Board[]; active: Board | null; onSelect: (id: string) => void; onReplace: (boardId: string, i: number, id: string) => void; onDirector: (b: Board) => void }) {
  const [open, setOpen] = React.useState<number | null>(null);
  const actions = useTakeActions();
  const qc = useQueryClient();
  const frames = useQuery({
    queryKey: ["storyboard", active?.id, active?.frames.join(",")],
    queryFn: () => Promise.all(active!.frames.map((id) => api.generation(id).catch(() => null))),
    enabled: !!active,
    refetchInterval: (q) => (q.state.data?.some((g) => !g || g.status === "queued" || g.status === "running") ? 2500 : false),
  });
  const create = useCreateGenerations();
  const [regen, setRegen] = React.useState<number | null>(null);

  const regenerate = async (g: GenerationDTO, i: number) => {
    if (!active) return;
    setRegen(i);
    const out = await create([{ kind: g.kind, modelId: g.modelId, params: { ...g.params, seed: freshSeed() }, inputs: g.inputs, parentId: g.id, idempotencyKey: newBatchKey("rg") }], "Regenerating frame");
    setRegen(null);
    if (out?.[0]) {
      onReplace(active.id, i, out[0].id);
      void qc.invalidateQueries({ queryKey: ["storyboard"] });
    }
  };

  if (!active) {
    return (
      <div className="pt-3">
        <h2 className="t-title mb-3 text-[22px]">Board</h2>
        <div className="grid min-h-[320px] place-items-center rounded-[6px] border border-border bg-surface/40 px-6 py-16 text-center">
          <div className="grid max-w-sm justify-items-center gap-2">
            <LayoutGrid className="size-5 text-subtle" aria-hidden />
            <p className="text-[15px] font-semibold">Your storyboard appears here</p>
            <p className="text-sm text-muted">Describe the story, choose how many frames, and press Generate. Each frame can be regenerated or animated on its own.</p>
          </div>
        </div>
      </div>
    );
  }
  const list = frames.data ?? [];
  const items = list.flatMap((g, i) => (g?.outputs[0] ? [{ gen: g, output: g.outputs[0], index: i }] : []));
  return (
    <section aria-label="Storyboard" className="min-w-0">
      <div className="sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-3 bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <h2 className="t-title text-[22px]">Board</h2>
        {boards.length > 1 ? (
          <div className="flex max-w-full gap-1 overflow-x-auto" role="tablist" aria-label="Your boards">
            {boards.map((b, i) => (
              <button key={b.id} role="tab" aria-selected={b.id === active.id} onClick={() => onSelect(b.id)} className={cn("h-8 shrink-0 rounded-[6px] px-3 text-[13px] font-[560] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", b.id === active.id ? "bg-[var(--daylight-soft)] text-grade" : "text-muted hover:bg-surface-2")}>
                Board {boards.length - i}
              </button>
            ))}
          </div>
        ) : null}
        <Button className="ml-auto" size="sm" variant="outline" onClick={() => onDirector(active)}>
          <Clapperboard /> Send to Director
        </Button>
      </div>
      <p className="mb-3 line-clamp-2 max-w-[70ch] text-[14px] text-muted">{active.prompt}</p>
      <ol className="grid grid-cols-2 gap-1 md:grid-cols-3">
        {active.frames.map((id, i) => {
          const g = list[i] ?? null;
          const o = g?.outputs[0];
          const state = g ? printStateFor(g.status) : "queued";
          return (
            <li key={`${id}-${i}`} className="group min-w-0">
              <div className="relative">
                <button type="button" disabled={!o} onClick={() => setOpen(items.findIndex((x) => x.index === i))} className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Open frame ${i + 1}`}>
                  <PrintFrame state={state} progress={g?.progress ?? 0} imageSrc={o?.thumbnailUrl ?? o?.url} aspect="16 / 9" grain={false} label={state === "developing" ? `Generating ${Math.round((g?.progress ?? 0) * 100)}%` : state === "queued" ? "Queued" : undefined} className="rounded-[6px]" />
                </button>
                <span className="t-data pointer-events-none absolute left-2 top-2 rounded-[4px] bg-black/70 px-1.5 py-0.5 text-[12px] font-bold text-fg">{i + 1}</span>
              </div>
              <div className="mt-1.5 flex items-center gap-1 text-[12.5px]">
                <span className="min-w-0 flex-1 truncate text-muted">{BEATS[i % BEATS.length]}</span>
                {g ? (
                  <button type="button" disabled={regen === i || g.status === "queued" || g.status === "running"} onClick={() => void regenerate(g, i)} className="inline-flex h-6 items-center gap-1 rounded-[4px] px-1.5 text-muted hover:text-fg disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Regenerate frame ${i + 1}`}>
                    {regen === i ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />} Regenerate
                  </button>
                ) : null}
                {o ? (
                  <Link href={`/app/video?image=${encodeURIComponent(o.id)}`} className="inline-flex h-6 items-center gap-1 rounded-[4px] px-1.5 text-grade hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <Film className="size-3.5" aria-hidden /> Animate
                  </Link>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {frames.isError ? <p className="mt-4 text-sm text-danger">Couldn&apos;t refresh the board. <button className="underline" onClick={() => frames.refetch()}>Retry</button></p> : null}
      {open !== null && open >= 0 && items.length ? <MediaLightbox open onOpenChange={(o) => !o && setOpen(null)} items={items} index={open} onIndexChange={setOpen} actions={actions} labelFor={(i) => `Frame ${(items[i]?.index ?? i) + 1}`} /> : null}
      {actions.confirmDialog}
    </section>
  );
}
