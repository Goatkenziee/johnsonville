"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, Info, UserRound } from "lucide-react";
import { api, ApiError, qk } from "@/lib/api/client";
import type { ModelSummaryDTO, ReadinessDTO } from "@/lib/api/types";
import { PRODUCTION_FORMATS, type CreateProductionInput, type ProductionFormat, type ProductionMode, type QualityTier } from "@/lib/director/schema";
import {
  Button,
  FieldError,
  FieldHint,
  Label,
  Segmented,
  Slider,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
  Input,
  toast,
} from "@/components/ui";
import { cn, formatCredits } from "@/lib/utils";
import { FORMAT_LABEL, MODE_LABEL } from "./labels";
import { ReadinessPanel } from "./readiness-panel";
import { StylePicker, useStyles } from "@/components/styles/style-picker";

const ASPECTS = ["16:9", "9:16", "1:1", "21:9", "4:5"] as const;
const LANGS: Array<[string, string]> = [
  ["en-US", "English"],
  ["es-ES", "Spanish"],
  ["fr-FR", "French"],
  ["de-DE", "German"],
  ["pt-BR", "Portuguese"],
  ["it-IT", "Italian"],
  ["ja-JP", "Japanese"],
  ["ko-KR", "Korean"],
  ["hi-IN", "Hindi"],
  ["zh-CN", "Chinese"],
];
const LENGTH_STOPS = [15, 30, 45, 60, 90, 120, 180, 300, 600, 900, 1200, 1800];
const lengthLabel = (s: number) => (s < 60 ? `${s} seconds` : s % 60 === 0 ? `${s / 60} min` : `${Math.floor(s / 60)} min ${s % 60} s`);
const TIERS: Array<{ value: QualityTier; label: string; hint: string }> = [
  { value: "draft", label: "Draft", hint: "Fast and cheap, for testing a story" },
  { value: "standard", label: "Standard", hint: "Balanced quality and cost" },
  { value: "premium", label: "Premium", hint: "Best model per shot, most retries" },
];
const AUTO = "__auto";

type ModelKey = "video" | "videoDialogue" | "image" | "tts" | "music";
const MODEL_ROWS: Array<{ key: ModelKey; label: string; kind: "video" | "image" | "audio"; match?: (m: ModelSummaryDTO) => boolean }> = [
  { key: "video", label: "Video", kind: "video" },
  { key: "videoDialogue", label: "Video with dialogue", kind: "video", match: (m) => m.capabilities?.nativeAudio === true || (m.strengths ?? []).includes("dialogue") },
  { key: "image", label: "Keyframes and cast sheets", kind: "image" },
  { key: "tts", label: "Voices", kind: "audio", match: (m) => m.kinds.includes("text-to-speech") },
  { key: "music", label: "Music", kind: "audio", match: (m) => m.kinds.includes("music") },
];

function Field({ label, hint, children, htmlFor }: { label: string; hint?: React.ReactNode; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-2 [&>[role=group]]:self-start">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <FieldHint>{hint}</FieldHint> : null}
    </div>
  );
}

function ToggleRow({ id, label, hint, checked, onChange }: { id: string; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <Label htmlFor={id}>{label}</Label>
        <FieldHint className="mt-0.5">{hint}</FieldHint>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

export function NewProduction() {
  const router = useRouter();
  const sp = useSearchParams();
  const [prompt, setPrompt] = React.useState(sp.get("prompt") ?? "");
  const [format, setFormat] = React.useState<ProductionFormat>((PRODUCTION_FORMATS as readonly string[]).includes(sp.get("format") ?? "") ? (sp.get("format") as ProductionFormat) : "short_film");
  const [mode, setMode] = React.useState<ProductionMode>("one_shot");
  const [length, setLength] = React.useState("60");
  const [aspect, setAspect] = React.useState<(typeof ASPECTS)[number]>("16:9");
  const [tier, setTier] = React.useState<QualityTier>("standard");
  const [budget, setBudget] = React.useState("");
  const [maxEpisodes, setMaxEpisodes] = React.useState("6");
  const [language, setLanguage] = React.useState("en-US");
  const [style, setStyle] = React.useState("");
  const [styleId, setStyleId] = React.useState<string | null>(sp.get("style"));
  const styles = useStyles();
  const [cast, setCast] = React.useState<string[]>([]);
  const [cp, setCp] = React.useState({ approveBible: true, approveStoryboard: false, approveCut: false });
  const [audio, setAudio] = React.useState({ dialogue: true, music: true, subtitles: true });
  const [models, setModels] = React.useState<Partial<Record<ModelKey, string>>>({});
  const [showAdvanced, setShowAdvanced] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Server-side estimate from the readiness panel (the models that will actually run each step). */
  const [readiness, setReadiness] = React.useState<{ data: ReadinessDTO | null; pending: boolean; stale: boolean }>({ data: null, pending: true, stale: false });
  const onReadiness = React.useCallback((data: ReadinessDTO | null, pending: boolean, stale: boolean) => setReadiness({ data, pending, stale }), []);

  const characters = useQuery({ queryKey: qk.characters, queryFn: api.characters, retry: false });
  const videoModels = useQuery({ queryKey: qk.models({ modality: "video" }), queryFn: () => api.models({ modality: "video" }), staleTime: 60_000 });
  const imageModels = useQuery({ queryKey: qk.models({ modality: "image" }), queryFn: () => api.models({ modality: "image" }), staleTime: 60_000, enabled: showAdvanced });
  const audioModels = useQuery({ queryKey: qk.models({ modality: "audio" }), queryFn: () => api.models({ modality: "audio" }), staleTime: 60_000, enabled: showAdvanced });

  const create = useMutation({
    mutationFn: (body: Partial<CreateProductionInput> & { prompt: string }) => api.createProduction(body),
    onSuccess: (p) => router.push(`/app/director/${p.id}`),
    onError: (e) => {
      const msg = e instanceof ApiError ? e.message : "Could not start the production.";
      setError(msg);
      toast.error(msg);
    },
  });

  // Rough price: target seconds x chosen (or default) video model price + overhead for keyframes, voices, music, checks.
  const estimate = React.useMemo(() => {
    const list = (videoModels.data ?? []).filter((m) => m.available);
    const chosen = models.video ? list.find((m) => m.id === models.video) : undefined;
    const sorted = [...list].sort((a, b) => b.quality - a.quality);
    const pick =
      chosen ??
      (tier === "draft" ? [...list].sort((a, b) => a.pricing.credits - b.pricing.credits)[0] : tier === "premium" ? sorted[0] : sorted[Math.floor(sorted.length / 3)] ?? sorted[0]);
    if (!pick) return null;
    const secs = Number(length);
    const perSec = pick.pricing.unit === "second" ? pick.pricing.credits : pick.pricing.credits / 5;
    const retries = tier === "premium" ? 1.5 : tier === "draft" ? 1 : 1.25;
    const video = secs * perSec * retries;
    const overhead = 20 + secs * 0.35 * (audio.music ? 1 : 0.6);
    const episodes = mode === "one_shot" ? 1 : mode === "series" ? Math.max(1, Number(maxEpisodes) || 1) : null;
    // Unless a specific video model was picked, use the server's estimate: it prices the model
    // that will actually run every step (the list under "What will run this"), so both numbers match.
    const fromServer = !chosen && readiness.data ? readiness.data.estimate.credits : null;
    // Until the server answers, show "Calculating…" instead of a rough figure that then jumps.
    const waiting = !chosen && fromServer === null && readiness.pending;
    const perEpisode = fromServer ?? Math.round(video + overhead);
    // The last answer stays up while a new one loads: shown dimmed, marked as updating.
    const updating = fromServer !== null && readiness.stale;
    return { perEpisode, total: episodes ? perEpisode * episodes : null, model: pick.name, fromServer: fromServer !== null, waiting, updating };
  }, [videoModels.data, models.video, tier, length, audio.music, mode, maxEpisodes, readiness]);

  const budgetNum = budget.trim() ? Math.max(0, Math.floor(Number(budget))) : null;
  const tooLow = budgetNum !== null && estimate && !estimate.waiting && budgetNum > 0 && budgetNum < estimate.perEpisode;

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (prompt.trim().length < 3) {
      setError("Write at least a few words about your film.");
      return;
    }
    setError(null);
    const overrides: Record<string, string> = {};
    for (const [k, v] of Object.entries(models)) if (v && v !== AUTO) overrides[k] = v;
    create.mutate({
      prompt: prompt.trim(),
      format,
      mode,
      aspectRatio: aspect,
      qualityTier: tier,
      targetEpisodeSeconds: Number(length),
      maxEpisodes: mode === "series" ? Math.max(1, Number(maxEpisodes) || 1) : null,
      budgetCredits: budgetNum && budgetNum > 0 ? budgetNum : null,
      style: style.trim() || undefined,
      // The checkpoint switches below decide where the Director stops. autoApprove: false would
      // make it stop at every checkpoint, ignoring them.
      autoApprove: true,
      settings: {
        models: overrides,
        audio: { dialogue: audio.dialogue, music: audio.music, sfx: true, subtitles: audio.subtitles },
        checkpoints: cp,
        language,
        styleId: styleId ?? undefined,
        characterIds: cast,
      } as CreateProductionInput["settings"],
    });
  }

  const chars = Array.isArray(characters.data) ? characters.data : [];
  const modelList = (row: (typeof MODEL_ROWS)[number]) => {
    const src = row.kind === "video" ? videoModels.data : row.kind === "image" ? imageModels.data : audioModels.data;
    return (src ?? []).filter((m) => m.available && (!row.match || row.match(m)));
  };

  return (
    <form onSubmit={submit} className="mx-auto w-full max-w-[1100px] px-4 py-6 md:px-6 md:py-8">
      <Link href="/app/director" className="mb-5 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ArrowLeft className="size-4" aria-hidden /> Productions
      </Link>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-8">
          <div>
            <h1 className="t-title text-[26px] leading-tight">Start a film</h1>
            <p className="mt-1 text-sm text-muted">One line in. The Director writes the treatment first; nothing is shot until you say so, and planning is free.</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="prompt">Your film in one line</Label>
            <Textarea
              id="prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
              }}
              rows={4}
              maxLength={8000}
              autoFocus
              aria-invalid={!!error && prompt.trim().length < 3}
              placeholder="A lighthouse keeper discovers the sea has started sending letters back."
              className="t-script min-h-32 rounded-[6px] bg-surface px-4 py-3.5 text-[19px] leading-snug"
            />
            <div className="flex items-center justify-between text-xs text-subtle">
              <span>Characters, places, tone and cliffhangers are written for you.</span>
              <span className="t-data">{prompt.length}/8000</span>
            </div>
          </div>

          <div className="grid gap-6 sm:grid-cols-2">
            <Field
              label="Format"
              hint={
                <Link href="/app/formats" className="text-grade underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  Make videos like this: follow a storytelling format
                </Link>
              }
            >
              <Select value={format} onValueChange={(v) => setFormat(v as ProductionFormat)}>
                <SelectTrigger aria-label="Format">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRODUCTION_FORMATS.map((f) => (
                    <SelectItem key={f} value={f}>
                      {FORMAT_LABEL[f]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Language" hint="Dialogue, narration and subtitles.">
              <Select value={language} onValueChange={setLanguage}>
                <SelectTrigger aria-label="Language">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LANGS.map(([v, l]) => (
                    <SelectItem key={v} value={v}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          <section aria-labelledby="style-h" className="space-y-2">
            <Label id="style-h">Style</Label>
            <StylePicker
              allowAuto
              value={styleId}
              onChange={(id) => {
                setStyleId(id);
                const st = styles.data?.find((x) => x.id === id);
                if (st?.aspectRatio && (ASPECTS as readonly string[]).includes(st.aspectRatio)) setAspect(st.aspectRatio as (typeof ASPECTS)[number]);
              }}
            />
            <Field label="Extra direction (optional)" htmlFor="style" hint="Added on top of the style, for example “handheld, desaturated”.">
              <Input id="style" value={style} onChange={(e) => setStyle(e.target.value)} maxLength={2000} placeholder="None" />
            </Field>
          </section>

          <Field label="Mode" hint={mode === "infinite" ? "Keeps writing and airing episodes until you stop it or the budget runs out." : mode === "series" ? "Episodes air one after another, each planned from the story so far." : "One finished film."}>
            <Segmented
              aria-label="Mode"
              value={mode}
              onValueChange={setMode}
              options={(["one_shot", "series", "infinite"] as const).map((m) => ({ value: m, label: MODE_LABEL[m] }))}
            />
          </Field>

          <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
            <Field label={mode === "one_shot" ? "Length" : "Episode length"} hint="Each episode shows a progress bar that fills toward this length while it is made.">
              <div className="flex items-center gap-4">
                <Slider
                  aria-label="Episode length"
                  min={0}
                  max={LENGTH_STOPS.length - 1}
                  step={1}
                  value={[Math.max(0, LENGTH_STOPS.indexOf(Number(length)))]}
                  onValueChange={([i]) => setLength(String(LENGTH_STOPS[i] ?? 60))}
                />
                <span className="t-data w-24 flex-none text-right text-[15px] font-semibold text-fg">{lengthLabel(Number(length))}</span>
              </div>
            </Field>
            <Field label="Aspect ratio">
              <Segmented aria-label="Aspect ratio" value={aspect} onValueChange={setAspect} options={ASPECTS.map((a) => ({ value: a, label: a }))} size="sm" />
            </Field>
          </div>

          {mode === "series" ? (
            <Field label="Episodes" htmlFor="eps">
              <Input id="eps" type="number" min={1} max={1000} value={maxEpisodes} onChange={(e) => setMaxEpisodes(e.target.value)} className="max-w-32" />
            </Field>
          ) : null}

          <Field label="Quality" hint={TIERS.find((t) => t.value === tier)?.hint}>
            <Segmented aria-label="Quality" value={tier} onValueChange={setTier} options={TIERS.map((t) => ({ value: t.value, label: t.label }))} />
          </Field>

          <section aria-labelledby="cast-h" className="space-y-2">
            <Label id="cast-h">Cast</Label>
            {characters.isPending ? (
              <div className="h-16 animate-pulse rounded-[6px] bg-surface" />
            ) : chars.length === 0 ? (
              <div className="flex items-center justify-between gap-4 rounded-[6px] border border-border bg-surface px-4 py-3">
                <p className="text-sm text-muted">No saved characters. The Director will invent the cast, or you can reuse your own faces and voices.</p>
                <Button variant="outline" size="sm" asChild>
                  <Link href="/app/characters">Create a character</Link>
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
                {chars.map((c) => {
                  const on = cast.includes(c.id);
                  const img = c.sheet?.thumbnailUrl ?? c.sheet?.url ?? c.references[0]?.thumbnailUrl ?? c.references[0]?.url;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setCast((cur) => (on ? cur.filter((x) => x !== c.id) : [...cur, c.id]))}
                      className={cn(
                        "flex items-center gap-3 rounded-[6px] border p-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        on ? "border-grade bg-grade/10" : "border-border bg-surface hover:bg-surface-2",
                      )}
                    >
                      <span className="grid size-10 flex-none place-items-center overflow-hidden rounded-[4px] bg-background text-subtle">
                        {img ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={img} alt="" className="size-full object-cover" />
                        ) : (
                          <UserRound className="size-4" aria-hidden />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{c.name}</span>
                        <span className="block truncate text-xs text-subtle">{on ? "In the cast" : c.description || "Character"}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section aria-labelledby="cp-h" className="rounded-[6px] border border-border bg-surface px-4 py-2">
            <h2 id="cp-h" className="pt-2 text-sm font-semibold">
              Approvals
            </h2>
            <p className="text-xs text-subtle">The Director pauses and waits for you at each one you turn on. Off means it keeps going.</p>
            <div className="divide-y divide-border">
              <ToggleRow id="cp-bible" label="Story bible" hint="Characters, places and visual style before any credits are spent." checked={cp.approveBible} onChange={(v) => setCp({ ...cp, approveBible: v })} />
              <ToggleRow id="cp-sb" label="Storyboard" hint="Keyframes for each episode before video is shot." checked={cp.approveStoryboard} onChange={(v) => setCp({ ...cp, approveStoryboard: v })} />
              <ToggleRow id="cp-cut" label="Final cut" hint="Watch each edited episode before it airs." checked={cp.approveCut} onChange={(v) => setCp({ ...cp, approveCut: v })} />
            </div>
          </section>

          <section>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="flex items-center gap-1.5 text-sm font-medium text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronDown className={cn("size-4 transition-transform", showAdvanced && "rotate-180")} aria-hidden />
              Advanced: models and sound
            </button>
            {showAdvanced ? (
              <div className="mt-4 space-y-5 rounded-[6px] border border-border bg-surface p-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  {MODEL_ROWS.map((row) => (
                    <Field key={row.key} label={row.label}>
                      <Select value={models[row.key] ?? AUTO} onValueChange={(v) => setModels((m) => ({ ...m, [row.key]: v === AUTO ? undefined : v }))}>
                        <SelectTrigger aria-label={row.label}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={AUTO}>Director chooses</SelectItem>
                          {modelList(row).map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  ))}
                </div>
                <div className="divide-y divide-border">
                  <ToggleRow id="au-d" label="Spoken dialogue" hint="Characters speak with their own voices." checked={audio.dialogue} onChange={(v) => setAudio({ ...audio, dialogue: v })} />
                  <ToggleRow id="au-m" label="Music" hint="A score per scene, lowered under speech." checked={audio.music} onChange={(v) => setAudio({ ...audio, music: v })} />
                  <ToggleRow id="au-s" label="Subtitles" hint="Created from the dialogue timing." checked={audio.subtitles} onChange={(v) => setAudio({ ...audio, subtitles: v })} />
                </div>
              </div>
            ) : null}
          </section>
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <div className="space-y-5 rounded-[6px] border border-border bg-surface p-5">
            <div>
              <p className="text-xs font-medium text-muted">Estimated cost</p>
              {estimate && !estimate.waiting ? (
                <>
                  <p className={cn("t-data mt-1 text-[32px] font-semibold leading-none text-accent transition-opacity", estimate.updating && "opacity-50")} aria-busy={estimate.updating}>
                    {formatCredits(estimate.total ?? estimate.perEpisode)}
                    <span className="ml-1.5 text-sm font-medium text-muted">credits{mode === "infinite" ? " per episode" : mode === "series" ? " in total" : ""}</span>
                    {estimate.updating ? <span className="ml-2 text-xs font-medium text-muted" aria-live="polite">Updating…</span> : null}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-subtle">
                    {mode === "series" ? `About ${formatCredits(estimate.perEpisode)} per episode. ` : ""}
                    {estimate.fromServer
                      ? `Estimate for ${Number(length) >= 60 ? `${Number(length) / 60} min` : `${length} s`} with the models listed under What will run this, including retakes. The real cost is shown as the Director works.`
                      : `Rough estimate: ${Number(length) >= 60 ? `${Number(length) / 60} min` : `${length} s`} of ${estimate.model} video plus keyframes, voices, music and quality checks. The real cost is shown as the Director works.`}
                  </p>
                </>
              ) : (
                <p className="mt-1 text-sm text-muted" aria-live="polite">
                  {videoModels.isPending || estimate?.waiting ? "Calculating…" : "No video model is available right now."}
                </p>
              )}
            </div>
            <Field label="Budget cap (credits)" htmlFor="budget" hint="The Director stops when it reaches this. Leave empty for no cap.">
              <Input id="budget" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^\d]/g, ""))} placeholder="No cap" />
            </Field>
            {tooLow ? (
              <p className="flex gap-2 rounded-[6px] bg-warning/10 p-3 text-xs text-warning">
                <Info className="mt-0.5 size-3.5 flex-none" aria-hidden />
                This cap is below the estimate for one episode, so the Director may stop before it finishes.
              </p>
            ) : null}
            {error ? <FieldError>{error}</FieldError> : null}
            <Button type="submit" variant="primary" size="lg" className="w-full" loading={create.isPending} disabled={prompt.trim().length < 3}>
              Write my treatment
            </Button>
            <p className="text-center text-xs text-subtle">
              Planning costs nothing. <span className="whitespace-nowrap">Ctrl+Enter</span> to submit.
            </p>
          </div>
          <ReadinessPanel
            className="mt-1"
            mode={mode === "one_shot" ? (Number(length) <= 90 ? "short" : "film") : "series"}
            minutes={(Number(length) || 60) / 60}
            qualityTier={tier}
            music={audio.music}
            dialogue={audio.dialogue}
            onData={onReadiness}
          />
        </aside>
      </div>
    </form>
  );
}
