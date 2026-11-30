"use client";
/**
 * /app/enhance: upscale image / video, edit image (with painted mask), remove background,
 * relight, face swap, try-on. Each tab maps to one TaskKind and its input roles.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { ImageIcon, Maximize2, PenLine, Shirt, Sparkles, SunMedium, UserRoundCog, Video, Eraser } from "lucide-react";
import { Field, Seg } from "@/components/create/fields";
import { Textarea, toast } from "@/components/ui";
import { api, ApiError } from "@/lib/api/client";
import type { AssetDTO } from "@/lib/api/types";
import type { GenerationParams, InputRef, TaskKind } from "@/lib/types/generation";
import { AssetSlot } from "./asset-slot";
import { MaskPainter } from "./mask-painter";
import { ModelRow, Notice, ToolGenerateButton, ToolLayout, ToolTabs, newBatchKey, useCreateGenerations, useKindModels, useTabParam, type ToolTab } from "./kit";
import { ToolResults } from "./results";

type Tab = "upscale-image" | "upscale-video" | "edit" | "remove-bg" | "relight" | "face-swap" | "try-on";
const TABS: ToolTab<Tab>[] = [
  { value: "upscale-image", label: "Upscale image", icon: ImageIcon },
  { value: "upscale-video", label: "Upscale video", icon: Video },
  { value: "edit", label: "Edit image", icon: PenLine },
  { value: "remove-bg", label: "Remove background", icon: Eraser },
  { value: "relight", label: "Relight", icon: SunMedium },
  { value: "face-swap", label: "Face swap", icon: UserRoundCog },
  { value: "try-on", label: "Try-on", icon: Shirt },
];

const DIRECTIONS = ["Left", "Right", "Top", "Bottom", "Front", "Back"] as const;
const MOODS = ["Natural", "Golden hour", "Studio", "Dramatic", "Neon", "Soft"] as const;

export function EnhanceTool() {
  const [tab, setTab] = useTabParam(TABS, "upscale-image");
  const sp = useSearchParams();
  const prefillId = sp.get("image") ?? sp.get("video");
  const prefill = useQuery({ queryKey: ["asset", prefillId], queryFn: () => api.asset(prefillId!), enabled: !!prefillId });
  return <EnhanceTab key={tab} tab={tab} setTab={setTab} prefill={prefill.data ?? null} />;
}

function EnhanceTab({ tab, setTab, prefill }: { tab: Tab; setTab: (t: Tab) => void; prefill: AssetDTO | null }) {
  const create = useCreateGenerations();
  const [busy, setBusy] = React.useState(false);
  const [pickedSrc, setSrc] = React.useState<AssetDTO | null | undefined>(undefined);
  const wantVideo = tab === "upscale-video";
  const src = pickedSrc === undefined ? (prefill && (prefill.kind === "video") === wantVideo && ["image", "video"].includes(prefill.kind) ? prefill : null) : pickedSrc;
  const [second, setSecond] = React.useState<AssetDTO | null>(null);
  const [scale, setScale] = React.useState(2);
  const [prompt, setPrompt] = React.useState("");
  const [mask, setMask] = React.useState<Blob | null>(null);
  const [direction, setDirection] = React.useState<(typeof DIRECTIONS)[number]>("Left");
  const [mood, setMood] = React.useState<(typeof MOODS)[number]>("Natural");
  const [swapTarget, setSwapTarget] = React.useState<"image" | "video">("image");

  const kind: TaskKind =
    tab === "upscale-image" ? "upscale-image"
    : tab === "upscale-video" ? "upscale-video"
    : tab === "edit" ? (mask ? "inpaint" : "image-edit")
    : tab === "remove-bg" ? "remove-background"
    : tab === "relight" ? "relight"
    : tab === "face-swap" ? (swapTarget === "video" ? "face-swap-video" : "face-swap-image")
    : "virtual-try-on";
  const m = useKindModels([kind]);

  const params: GenerationParams = React.useMemo(() => {
    if (tab === "upscale-image" || tab === "upscale-video") return { scale };
    if (tab === "edit") return { prompt };
    if (tab === "relight") return { prompt: `Relight from the ${direction.toLowerCase()}, ${mood.toLowerCase()} mood${prompt.trim() ? `. ${prompt.trim()}` : ""}`, extra: { direction: direction.toLowerCase(), mood: mood.toLowerCase() } };
    if (tab === "try-on" && prompt.trim()) return { prompt };
    return {};
  }, [tab, scale, prompt, direction, mood]);

  const labels: Record<Tab, { src: string; second?: string; button: string; icon: typeof Sparkles }> = {
    "upscale-image": { src: "Image", button: "Upscale image", icon: Maximize2 },
    "upscale-video": { src: "Video", button: "Upscale video", icon: Maximize2 },
    edit: { src: "Image", button: mask ? "Edit painted area" : "Edit image", icon: PenLine },
    "remove-bg": { src: "Image", button: "Remove background", icon: Eraser },
    relight: { src: "Image", button: "Relight", icon: SunMedium },
    "face-swap": { src: swapTarget === "video" ? "Target video" : "Target image", second: "Face to use", button: "Swap face", icon: UserRoundCog },
    "try-on": { src: "Person", second: "Garment", button: "Try on", icon: Shirt },
  };
  const L = labels[tab];

  const invalid = !src
    ? `Add ${L.src.toLowerCase().startsWith("a") ? "an" : "a"} ${L.src.toLowerCase()}.`
    : L.second && !second
      ? `Add the ${L.second.toLowerCase()}.`
      : tab === "edit" && !prompt.trim()
        ? "Describe the change."
        : !m.model
          ? "No model can do this yet."
          : null;

  const run = async () => {
    if (!src || !m.model) return;
    setBusy(true);
    try {
      const inputs: InputRef[] = [{ role: tab === "upscale-video" || (tab === "face-swap" && swapTarget === "video") ? "source_video" : "source_image", assetId: src.id }];
      if (tab === "face-swap" && second) inputs.push({ role: "face", assetId: second.id });
      if (tab === "try-on" && second) inputs.push({ role: "garment", assetId: second.id });
      if (tab === "edit" && mask) {
        const up = await api.upload(mask, { filename: "mask.png" });
        inputs.push({ role: "mask", assetId: up.id });
      }
      await create([{ kind, modelId: m.model.id, inputs, params, idempotencyKey: newBatchKey("enh") }], "Started");
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't upload the mask. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ToolLayout
      title="Upscale and edit"
      tabs={<ToolTabs tabs={TABS} value={tab} onChange={setTab} label="Enhance tools" />}
      panel={
        <>
          <ModelRow m={m} title="Choose a model" />
          {tab === "face-swap" ? (
            <Field label="Target">
              <Seg aria-label="Target type" value={swapTarget} onChange={(v) => { setSwapTarget(v); setSrc(null); }} options={[{ value: "image", label: "Image" }, { value: "video", label: "Video" }]} />
            </Field>
          ) : null}
          {tab === "edit" && src && src.kind === "image" ? (
            <Field label="Image" hint="Paint to limit the edit">
              <MaskPainter key={src.id} image={src} onChange={setMask} />
              <button type="button" onClick={() => { setSrc(null); setMask(null); }} className="mt-2 text-xs text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Use a different image
              </button>
            </Field>
          ) : (
            <Field label={L.src}>
              <AssetSlot label={L.src} accept={tab === "upscale-video" || (tab === "face-swap" && swapTarget === "video") ? "video" : "image"} value={src} onChange={setSrc} />
            </Field>
          )}
          {L.second ? (
            <Field label={L.second}>
              <AssetSlot label={L.second} accept="image" value={second} onChange={setSecond} aspect={tab === "try-on" ? "1 / 1" : "16 / 9"} />
            </Field>
          ) : null}
          {tab === "upscale-image" || tab === "upscale-video" ? (
            <Field label="Scale">
              <Seg aria-label="Scale factor" value={scale} onChange={setScale} options={[{ value: 2, label: "2x" }, { value: 4, label: "4x" }, ...(tab === "upscale-image" ? [{ value: 8, label: "8x" }] : [])]} />
            </Field>
          ) : null}
          {tab === "edit" ? (
            <Field label="Instruction" htmlFor="en-prompt">
              <Textarea id="en-prompt" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value.slice(0, 1000))} placeholder="Replace the sky with a stormy sunset" />
            </Field>
          ) : null}
          {tab === "relight" ? (
            <>
              <Field label="Light direction">
                <Seg aria-label="Light direction" value={direction} onChange={setDirection} options={DIRECTIONS.map((d) => ({ value: d, label: d }))} />
              </Field>
              <Field label="Mood">
                <Seg aria-label="Mood" value={mood} onChange={setMood} options={MOODS.map((d) => ({ value: d, label: d }))} />
              </Field>
            </>
          ) : null}
          {tab === "remove-bg" ? <Notice>Returns a PNG with a transparent background.</Notice> : null}
          {tab === "edit" && !mask ? <Notice>Without a painted area the whole image is edited from your instruction.</Notice> : null}
        </>
      }
      footer={<ToolGenerateButton label={L.button} icon={L.icon} kind={kind} model={m.model} params={params} invalidReason={invalid} busy={busy} onClick={() => void run()} />}
      results={<ToolResults kinds={tab === "edit" ? ["image-edit", "inpaint"] : tab === "face-swap" ? ["face-swap-image", "face-swap-video"] : [kind]} emptyIcon={L.icon} emptyTitle="Results appear here" emptyBody="Add your input on the left and press the button." />}
    />
  );
}
