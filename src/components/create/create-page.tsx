"use client";
/**
 * CreatePage: /app/video and /app/image. Composer (400px Booth column) + results (Masking).
 * Below `lg` the results take the page and the composer becomes a bottom dock + sheet.
 *
 * Query params: ?recreate=<generationId>  ?image=<assetId> (start frame / reference)
 *               ?move=<presetId>          ?effect=<presetId>          ?model=<modelId>
 */
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { SlidersHorizontal } from "lucide-react";
import { Sheet, SheetContent, SheetTitle, toast } from "@/components/ui";
import { useCurrentProject } from "@/components/shell/project-context";
import { api } from "@/lib/api/client";
import type { GenerationDTO } from "@/lib/api/types";
import { getPreset } from "@/lib/presets";
import { CreateComposer, patchFromGeneration } from "./composer";
import { GenerateButton } from "./generate-button";
import { ModelPickerDialog, ModelPill } from "./model-picker";
import { PromptBox } from "./script-box";
import { TakesColumn } from "./takes-column";
import { useComposer, type CreateModality } from "./use-composer";

export function CreatePage({ modality }: { modality: CreateModality }) {
  const c = useComposer({ modality });
  const params = useSearchParams();
  const router = useRouter();
  const { projectId } = useCurrentProject();
  const [focusId, setFocusId] = React.useState<string | null>(null);
  const [sheet, setSheet] = React.useState(false);
  const [picker, setPicker] = React.useState(false);
  const { load, set } = c;

  React.useEffect(() => set({ projectId }), [projectId, set]);

  // Apply query params once per distinct value.
  const applied = React.useRef<string>("");
  const ready = !c.modelsLoading;
  React.useEffect(() => {
    if (!ready) return;
    const key = params.toString();
    if (applied.current === key) return;
    applied.current = key;
    const recreate = params.get("recreate");
    const image = params.get("image");
    const move = params.get("move");
    const model = params.get("model");
    const effect = params.get("effect");
    void (async () => {
      if (recreate) {
        try {
          const g = await api.generation(recreate);
          load(await patchFromGeneration(g));
        } catch {
          toast.error("Couldn't load that generation.");
        }
      }
      if (image) {
        try {
          const a = await api.asset(image);
          load(modality === "video" ? { mode: "generate", startFrame: a } : { references: [a] });
        } catch {
          toast.error("Couldn't load that image.");
        }
      }
      if (move && getPreset(move)) load({ mode: "generate", cameraMotionId: move });
      if (effect && getPreset(effect)) load({ effectId: effect });
      if (model) load({ modelId: model });
    })();
  }, [ready, params, load, modality]);

  const onSubmitted = React.useCallback((gens: GenerationDTO[]) => {
    setSheet(false);
    if (gens[0]) setFocusId(gens[0].id);
  }, []);

  const onRemix = React.useCallback(
    async (g: GenerationDTO) => {
      const target = g.kind.includes("video") || g.kind === "lipsync" ? "video" : "image";
      if (target !== modality) {
        router.push(`/app/${target}?recreate=${g.id}`);
        return;
      }
      load(await patchFromGeneration(g));
      setSheet(true);
      toast.message("Settings loaded. Adjust and Generate.");
    },
    [load, modality, router],
  );

  const title = modality === "video" ? "Video" : "Image";

  return (
    <div className="lg:grid lg:h-full lg:grid-cols-[400px_minmax(0,1fr)]">
      {/* Desktop composer */}
      <aside aria-label={`${title} settings`} className="hidden border-r border-border bg-surface lg:flex lg:h-full lg:min-h-0 lg:flex-col">
        <CreateComposer composer={c} onSubmitted={onSubmitted} title={title} className="h-full" />
      </aside>

      {/* Results */}
      <div className="min-w-0 px-4 pb-[220px] sm:px-6 lg:h-full lg:overflow-y-auto lg:pb-10">
        <h1 className="sr-only lg:hidden">{title}</h1>
        <TakesColumn modality={modality} focusId={focusId} onRemix={onRemix} />
      </div>

      {/* Mobile dock */}
      <div className="fixed inset-x-0 bottom-[calc(60px+env(safe-area-inset-bottom))] z-30 border-t border-border bg-surface px-4 pb-3 pt-3 md:bottom-0 lg:hidden">
        <PromptBox
          compact
          value={c.state.prompt}
          onChange={(v) => c.set({ prompt: v })}
          onCastChange={c.setCharacterIds}
          placeholder={modality === "video" ? "Describe the shot" : "Describe the image"}
          className="mb-2"
        />
        <div className="mb-2.5 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
          <ModelPill compact model={c.model} loading={c.modelsLoading} onClick={() => setPicker(true)} />
          <button
            type="button"
            onClick={() => setSheet(true)}
            className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full border border-border-strong bg-surface-2 px-3 text-[12.5px] font-[560] text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <SlidersHorizontal className="size-3.5" aria-hidden />
            Settings
          </button>
          {c.state.durationSec && modality === "video" ? <Chip onClick={() => setSheet(true)}>{c.state.durationSec} s</Chip> : null}
          {c.state.aspectRatio ? <Chip onClick={() => setSheet(true)}>{c.state.aspectRatio}</Chip> : null}
          {c.state.cameraMotionId ? <Chip onClick={() => setSheet(true)}>{getPreset(c.state.cameraMotionId)?.name}</Chip> : null}
        </div>
        <GenerateButton composer={c} onSubmitted={onSubmitted} compact />
      </div>

      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent side="bottom" className="max-h-[90dvh] gap-0 overflow-hidden bg-surface p-0 lg:hidden">
          <SheetTitle className="sr-only">{title} settings</SheetTitle>
          <CreateComposer composer={c} onSubmitted={onSubmitted} title={title} className="max-h-[90dvh]" inSheet />
        </SheetContent>
      </Sheet>
      <ModelPickerDialog open={picker} onOpenChange={setPicker} models={c.modeModels} value={c.state.modelId} onSelect={c.setModel} />
    </div>
  );
}

function Chip({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="t-data inline-flex h-[30px] shrink-0 items-center rounded-full border border-border-strong bg-surface-2 px-3 text-[12.5px] font-[560] text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </button>
  );
}
