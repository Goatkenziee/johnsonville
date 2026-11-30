"use client";
/**
 * /app/moves: camera moves + effects library. Tabs (Camera moves / Effects), category chips,
 * search, tile grid and a detail drawer with the description, the prompt fragment, recommended
 * models and "Use in video" (→ /app/video?move=id, or effect via ?effect=).
 * Tiles use your latest generated still as the backdrop so the diagrams sit on real media.
 */
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Copy, Search, Video } from "lucide-react";
import { Button, Input, Sheet, SheetContent, SheetDescription, SheetTitle, toast } from "@/components/ui";
import { CategoryChips, MoveDiagram, PresetGrid, presetCategories, usePresets } from "@/components/create/presets";
import { api, qk } from "@/lib/api/client";
import type { Preset } from "@/lib/presets";
import { cn } from "@/lib/utils";

type Tab = "camera" | "effect";

function useBackdrop(): string | null {
  const q = useQuery({
    queryKey: qk.assets({ kind: "image", backdrop: true }),
    queryFn: () => api.assets({ kind: "image", limit: 1 }),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const a = q.data?.items[0];
  return a ? (a.thumbnailUrl ?? a.url) : null;
}

export function MovesLibrary({ initialTab = "camera" }: { initialTab?: Tab }) {
  const [tab, setTab] = React.useState<Tab>(initialTab);
  const [q, setQ] = React.useState("");
  const [cat, setCat] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<Preset | null>(null);
  const camera = usePresets("camera");
  const effects = usePresets("effect");
  const presets = tab === "camera" ? camera.presets : effects.presets;
  // Tiles stay plain dark frames here: the diagram is the content. The drawer shows your
  // latest image behind the selected move for scale.
  const still = useBackdrop();
  const models = useQuery({ queryKey: qk.models({ modality: "video" }), queryFn: () => api.models({ modality: "video" }), staleTime: 5 * 60_000 });

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 pb-16 pt-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="t-title text-[26px] leading-none">Moves and effects</h1>
          <p className="mt-2 text-sm text-muted">Pick how the camera travels or what happens in the shot, then use it in a video.</p>
        </div>
        <div role="tablist" aria-label="Library" className="inline-flex gap-0.5 rounded-[6px] border border-border bg-surface p-0.5">
          {(
            [
              ["camera", `Camera moves`, camera.presets.length],
              ["effect", `Effects`, effects.presets.length],
            ] as const
          ).map(([v, label, n]) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={tab === v}
              onClick={() => {
                setTab(v);
                setCat(null);
              }}
              className={cn(
                "inline-flex h-8 items-center gap-2 rounded-[5px] px-3 text-[13px] font-[560] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                tab === v ? "bg-elevated text-fg" : "text-muted hover:text-fg",
              )}
            >
              {label}
              <span className="t-data text-xs text-subtle">{n}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="sticky top-0 z-10 -mx-4 mt-5 grid gap-3 border-b border-border bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 md:grid-cols-[minmax(0,1fr)_280px] md:items-center">
        <CategoryChips categories={presetCategories(presets)} value={cat} onChange={setCat} className="order-2 md:order-1" />
        <div className="relative order-1 md:order-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === "camera" ? "Search moves" : "Search effects"} aria-label="Search" className="h-9 rounded-[6px] pl-9" />
        </div>
      </div>

      <div className="mt-5">
        <PresetGrid
          presets={presets}
          query={q}
          category={cat}
          value={detail?.id}
          onSelect={setDetail}
          columns="grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-6"
        />
      </div>

      <Sheet open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <SheetContent side="right" className="w-[min(100vw,440px)] gap-0 bg-surface p-0">
          {detail ? (
            <>
              <div className="relative aspect-video w-full overflow-hidden border-b border-border bg-background">
                {detail.previewUrl ? (
                  /\.(mp4|webm|mov)(\?|$)/i.test(detail.previewUrl) ? (
                    <video src={detail.previewUrl} autoPlay muted loop playsInline className="absolute inset-0 size-full object-cover" />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={detail.previewUrl} alt="" className="absolute inset-0 size-full object-cover" />
                  )
                ) : still ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={still} alt="" className="absolute inset-0 size-full object-cover opacity-50 blur-[2px]" />
                ) : null}
                {detail.kind === "camera" ? (
                  <span className={cn("absolute inset-0 grid place-items-center", (still || detail.previewUrl) && "bg-black/55")}>
                    <MoveDiagram preset={detail} className="h-1/2 w-auto" />
                  </span>
                ) : null}
              </div>
              <div className="grid gap-5 overflow-y-auto p-5">
                <div>
                  <p className="text-xs text-subtle">{detail.category}</p>
                  <SheetTitle className="t-title mt-1 text-[22px]">{detail.name}</SheetTitle>
                  <SheetDescription className="mt-2 text-sm text-muted">{detail.description}</SheetDescription>
                </div>
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[12.5px] font-semibold">Prompt fragment</p>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(detail.promptFragment).then(
                          () => toast.success("Copied"),
                          () => toast.error("Couldn't copy"),
                        );
                      }}
                      className="inline-flex items-center gap-1 rounded-[4px] text-xs text-grade hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Copy className="size-3" aria-hidden /> Copy
                    </button>
                  </div>
                  <p className="rounded-[6px] border border-border bg-background p-3 text-[13.5px] leading-relaxed text-fg">{detail.promptFragment}</p>
                  <p className="mt-2 text-xs text-subtle">Added to your prompt when the model has no native control for this.</p>
                </div>
                <div>
                  <p className="mb-2 text-[12.5px] font-semibold">Works best with</p>
                  <RecommendedModels preset={detail} models={models.data ?? []} loading={models.isLoading} />
                </div>
                {detail.tags?.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {detail.tags.map((t) => (
                      <span key={t} className="rounded-full border border-border px-2.5 py-0.5 text-xs capitalize text-muted">
                        {t}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="mt-auto border-t border-border p-5">
                <Button asChild variant="primary" size="lg" className="w-full rounded-[6px] shadow-none">
                  <Link href={detail.kind === "camera" ? `/app/video?move=${encodeURIComponent(detail.id)}` : `/app/video?effect=${encodeURIComponent(detail.id)}`}>
                    <Video aria-hidden /> Use in video
                  </Link>
                </Button>
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function RecommendedModels({ preset, models, loading }: { preset: Preset; models: Array<{ id: string; name: string; vendor: string; capabilities: { cameraControl?: string } }>; loading: boolean }) {
  if (loading) return <p className="text-sm text-subtle">Loading models</p>;
  const ids = preset.recommendedModels ?? [];
  let list = ids.length ? models.filter((m) => ids.includes(m.id)) : [];
  if (!list.length && preset.kind === "camera") list = models.filter((m) => m.capabilities.cameraControl === "native").slice(0, 4);
  if (!list.length) return <p className="text-sm text-muted">Every video model. It&apos;s written into the prompt.</p>;
  return (
    <ul className="grid gap-1">
      {list.map((m) => (
        <li key={m.id}>
          <Link
            href={`/app/video?model=${encodeURIComponent(m.id)}${preset.kind === "camera" ? `&move=${encodeURIComponent(preset.id)}` : ""}`}
            className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2 text-[13px] hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="font-semibold">{m.name}</span>
            <span className="text-xs text-subtle">{m.vendor}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
