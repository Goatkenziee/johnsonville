"use client";
/**
 * useTakeActions: everything you can do to a finished result, shared by ResultCard, the
 * MediaLightbox and the library drawer. Each action toasts with the same verb as its button
 * ("Upscale" → "Upscaling", "Publish" → "Published").
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, toast } from "@/components/ui";
import { api, ApiError, qk } from "@/lib/api/client";
import type { AssetDTO, GenerationDTO, ModelSummaryDTO } from "@/lib/api/types";
import type { TaskKind } from "@/lib/types/generation";

function errMsg(e: unknown, fallback: string) {
  if (e instanceof ApiError && e.status === 402) return "Not enough credits for this.";
  return e instanceof ApiError ? e.message : fallback;
}

/** First usable model for a task kind, preferring `prefer` when it can do it. */
async function modelFor(qc: ReturnType<typeof useQueryClient>, kind: TaskKind, prefer?: string): Promise<ModelSummaryDTO | null> {
  const models = await qc.fetchQuery({ queryKey: qk.models({ kind }), queryFn: () => api.models({ kind }), staleTime: 5 * 60_000 });
  const usable = models.filter((m) => !m.hidden && m.available && m.kinds.includes(kind));
  return usable.find((m) => m.id === prefer) ?? [...usable].sort((a, b) => b.quality - a.quality)[0] ?? null;
}

export function downloadAsset(a: AssetDTO, name?: string) {
  const link = document.createElement("a");
  link.href = a.url;
  const ext = a.mime.split("/")[1]?.replace("quicktime", "mov").replace("jpeg", "jpg") ?? "bin";
  link.download = `${name ?? a.title ?? a.id}.${ext}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export interface TakeActions {
  upscale: (a: AssetDTO, parent?: GenerationDTO) => Promise<void>;
  extend: (a: AssetDTO, parent?: GenerationDTO) => Promise<void>;
  animate: (a: AssetDTO) => void;
  lipSync: (a: AssetDTO) => void;
  useAsStartFrame: (a: AssetDTO) => void;
  download: (a: AssetDTO) => void;
  togglePublic: (g: GenerationDTO) => Promise<void>;
  toggleKeep: (g: GenerationDTO, kept: boolean) => Promise<boolean>;
  retry: (g: GenerationDTO) => Promise<void>;
  cancel: (g: GenerationDTO) => Promise<void>;
  /** Opens a confirm dialog (render `confirmDialog`). */
  requestDelete: (g: GenerationDTO) => void;
  confirmDialog: React.ReactNode;
}

export function useTakeActions(): TakeActions {
  const qc = useQueryClient();
  const router = useRouter();
  const [pendingDelete, setPendingDelete] = React.useState<GenerationDTO | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const refresh = React.useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["generations"] });
    void qc.invalidateQueries({ queryKey: qk.me });
  }, [qc]);

  const derive = React.useCallback(
    async (kind: TaskKind, a: AssetDTO, parent: GenerationDTO | undefined, label: string) => {
      const role = a.kind === "video" ? "source_video" : "source_image";
      const m = await modelFor(qc, kind, parent?.modelId);
      if (!m) {
        toast.error(`No model can ${label.toLowerCase()} this yet.`);
        return;
      }
      try {
        await api.createGeneration({
          kind,
          modelId: m.id,
          inputs: [{ role, assetId: a.id }],
          params: kind === "extend-video" ? { prompt: parent?.prompt ?? undefined, durationSec: parent?.params.durationSec } : kind.startsWith("upscale") ? { scale: 2 } : {},
          ...(parent ? { parentId: parent.id } : {}),
        });
        toast.success(`${label === "Upscale" ? "Upscaling" : "Extending"} with ${m.name}`);
        refresh();
      } catch (e) {
        toast.error(errMsg(e, `Couldn't ${label.toLowerCase()}. Try again.`));
      }
    },
    [qc, refresh],
  );

  return {
    upscale: (a, parent) => derive(a.kind === "video" ? "upscale-video" : "upscale-image", a, parent, "Upscale"),
    extend: (a, parent) => derive("extend-video", a, parent, "Extend"),
    animate: (a) => router.push(`/app/video?image=${encodeURIComponent(a.id)}`),
    lipSync: (a) => router.push(`/app/voices?video=${encodeURIComponent(a.id)}`),
    useAsStartFrame: (a) => router.push(`/app/video?image=${encodeURIComponent(a.id)}`),
    download: (a) => downloadAsset(a),
    togglePublic: async (g) => {
      try {
        await api.updateGeneration(g.id, { isPublic: !g.isPublic });
        toast.success(g.isPublic ? "Unpublished" : "Published to Showcase");
        refresh();
      } catch (e) {
        toast.error(errMsg(e, "Couldn't change visibility."));
      }
    },
    toggleKeep: async (g, kept) => {
      try {
        const r = kept ? await api.unlike(g.id) : await api.like(g.id);
        refresh();
        return r.liked;
      } catch (e) {
        toast.error(errMsg(e, "Couldn't update. Try again."));
        return kept;
      }
    },
    retry: async (g) => {
      try {
        await api.createGeneration({ kind: g.kind, modelId: g.modelId, params: g.params, inputs: g.inputs, ...(g.parentId ? { parentId: g.parentId } : {}) });
        toast.success("Retrying");
        refresh();
      } catch (e) {
        toast.error(errMsg(e, "Couldn't retry. Try again."));
      }
    },
    cancel: async (g) => {
      try {
        await api.cancelGeneration(g.id);
        toast.success("Canceled. Not billed.");
        refresh();
      } catch (e) {
        toast.error(errMsg(e, "Couldn't cancel."));
      }
    },
    requestDelete: (g) => setPendingDelete(g),
    confirmDialog: (
      <Dialog open={!!pendingDelete} onOpenChange={(o) => !o && setPendingDelete(null)}>
        <DialogContent size="sm">
          <DialogTitle className="text-lg">Delete this result?</DialogTitle>
          <DialogDescription>
            {pendingDelete && pendingDelete.outputs.length > 1 ? `All ${pendingDelete.outputs.length} outputs of this generation are deleted.` : "The media is removed from your library."} This can&apos;t be undone.
          </DialogDescription>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPendingDelete(null)}>
              Keep
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={async () => {
                if (!pendingDelete) return;
                setDeleting(true);
                try {
                  await api.deleteGeneration(pendingDelete.id);
                  toast.success("Deleted");
                  refresh();
                  void qc.invalidateQueries({ queryKey: ["assets"] });
                  setPendingDelete(null);
                } catch (e) {
                  toast.error(errMsg(e, "Couldn't delete."));
                } finally {
                  setDeleting(false);
                }
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    ),
  };
}
