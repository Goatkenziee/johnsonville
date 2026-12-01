"use client";
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Pause, Play, Settings2, SquareArrowOutUpRight, Square, Trash2 } from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Segmented,
  Skeleton,
  Slider,
  Switch,
  toast,
} from "@/components/ui";
import { RUNNING_PRODUCTION } from "@/components/shell/nav";
import { ApiError, api, qk } from "@/lib/api/client";
import type { ProductionStateDTO, ProductionSummaryDTO } from "@/lib/api/types";
import type { ProductionSettings, ProductionStatus } from "@/lib/director/schema";
import { cn } from "@/lib/utils";

type Row = Pick<ProductionSummaryDTO, "id" | "title" | "status">;

/** Apply `fn` to every cached productions list (array or paginated) without knowing which one. */
function patchLists(qc: ReturnType<typeof useQueryClient>, fn: (items: ProductionSummaryDTO[]) => ProductionSummaryDTO[]) {
  qc.setQueriesData({ queryKey: qk.productions }, (old: unknown) => {
    if (Array.isArray(old)) return fn(old as ProductionSummaryDTO[]);
    if (old && typeof old === "object" && Array.isArray((old as { items?: unknown }).items)) {
      const o = old as { items: ProductionSummaryDTO[] };
      return { ...o, items: fn(o.items) };
    }
    return old;
  });
}

export const isRunning = (s: ProductionStatus) => RUNNING_PRODUCTION.has(s);
export const canPause = (s: ProductionStatus) => isRunning(s) || s === "awaiting_approval";
export const canResume = (s: ProductionStatus) => s === "paused";
export const canStop = (s: ProductionStatus) => isRunning(s) || s === "paused" || s === "awaiting_approval" || s === "draft";

/** Pause / resume / stop / delete with optimistic list updates and toasts. */
export function useProductionActions(p: Row, opts: { onDeleted?: () => void } = {}) {
  const qc = useQueryClient();
  const run = (kind: "pause" | "resume" | "stop" | "delete") => {
    const next: Record<typeof kind, ProductionStatus | null> = { pause: "paused", resume: "producing", stop: "stopped", delete: null };
    const call = { pause: api.pauseProduction, resume: api.resumeProduction, stop: api.stopProduction, delete: api.deleteProduction }[kind];
    return { next: next[kind], call };
  };
  const make = (kind: "pause" | "resume" | "stop" | "delete", done: string, failed: string) => {
    const { next, call } = run(kind);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return useMutation({
      mutationFn: () => call(p.id),
      onMutate: async () => {
        await qc.cancelQueries({ queryKey: qk.productions });
        const snap = qc.getQueriesData({ queryKey: qk.productions });
        patchLists(qc, (items) => (next ? items.map((x) => (x.id === p.id ? { ...x, status: next } : x)) : items.filter((x) => x.id !== p.id)));
        return { snap };
      },
      onError: (e, _v, ctx) => {
        ctx?.snap.forEach(([key, data]) => qc.setQueryData(key, data));
        toast.error(e instanceof ApiError ? e.message : failed);
      },
      onSuccess: () => {
        toast.success(done);
        if (kind === "delete") opts.onDeleted?.();
      },
      onSettled: () => {
        void qc.invalidateQueries({ queryKey: qk.productions });
        void qc.invalidateQueries({ queryKey: qk.production(p.id) });
      },
    });
  };
  return {
    pause: make("pause", `Paused ${p.title}`, "Could not pause the production."),
    resume: make("resume", `Resumed ${p.title}`, "Could not resume the production."),
    stop: make("stop", `Stopped ${p.title}`, "Could not stop the production."),
    remove: make("delete", "Production deleted", "Could not delete the production."),
  };
}

/** Three-dot menu: Open, Edit settings, Pause/Resume, Cancel (stop), Delete. Owns its confirm dialogs. */
export function ProductionMenu({ p, className, tone = "default", onDeleted }: { p: ProductionSummaryDTO; className?: string; tone?: "default" | "overlay"; onDeleted?: () => void }) {
  const act = useProductionActions(p, { onDeleted });
  const [dialog, setDialog] = React.useState<null | "edit" | "stop" | "delete">(null);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant={tone === "overlay" ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label={`Actions for ${p.title}`}
            className={cn(tone === "overlay" && "border-0 bg-black/65 text-fg backdrop-blur hover:bg-black/80", className)}
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem asChild>
            <Link href={`/app/director/${p.id}`}>
              <SquareArrowOutUpRight /> Open
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog("edit")}>
            <Settings2 /> Edit settings
          </DropdownMenuItem>
          {canResume(p.status) ? (
            <DropdownMenuItem onSelect={() => act.resume.mutate()}>
              <Play /> Resume
            </DropdownMenuItem>
          ) : canPause(p.status) ? (
            <DropdownMenuItem onSelect={() => act.pause.mutate()}>
              <Pause /> Pause
            </DropdownMenuItem>
          ) : null}
          {canStop(p.status) ? (
            <DropdownMenuItem danger onSelect={() => setDialog("stop")}>
              <Square /> Cancel production
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem danger onSelect={() => setDialog("delete")}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDialog
        open={dialog === "stop"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Cancel ${p.title}?`}
        body="The Director stops now. Finished shots and episodes stay in the production, and you will not be charged for work that has not started."
        keep="Keep it running"
        confirm="Cancel production"
        loading={act.stop.isPending}
        onConfirm={() => act.stop.mutate(undefined, { onSettled: () => setDialog(null) })}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Delete ${p.title}?`}
        body="This removes the production, its episodes and shots. Clips already saved to your library stay there."
        keep="Keep it"
        confirm="Delete production"
        loading={act.remove.isPending}
        onConfirm={() => act.remove.mutate(undefined, { onSettled: () => setDialog(null) })}
      />
      {dialog === "edit" ? <ProductionSettingsDialog p={p} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

/** Standalone stop confirmation (used by the hero buttons). */
export function ConfirmStop({ p, open, onClose }: { p: Row; open: boolean; onClose: () => void }) {
  const act = useProductionActions(p);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Cancel ${p.title}?`}
      body="The Director stops now. Finished shots and episodes stay in the production, and you will not be charged for work that has not started."
      keep="Keep it running"
      confirm="Cancel production"
      loading={act.stop.isPending}
      onConfirm={() => act.stop.mutate(undefined, { onSettled: onClose })}
    />
  );
}

function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  keep,
  confirm,
  loading,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  body: string;
  keep: string;
  confirm: string;
  loading: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {keep}
          </Button>
          <Button variant="danger" loading={loading} onClick={onConfirm}>
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const RESOLUTIONS = ["720p", "1080p", "2160p"] as const;

/** Edit title, visibility and the production's working settings. */
export function ProductionSettingsDialog({ p, onClose }: { p: Row & { isPublic?: boolean }; onClose: () => void }) {
  const qc = useQueryClient();
  const state = useQuery({ queryKey: qk.production(p.id), queryFn: () => api.production(p.id), retry: false });
  const [title, setTitle] = React.useState(p.title);
  const [isPublic, setIsPublic] = React.useState(Boolean(p.isPublic));
  const [s, setS] = React.useState<ProductionSettings | null>(null);
  const loaded = React.useRef(false);

  React.useEffect(() => {
    const d: ProductionStateDTO | undefined = state.data;
    if (d && !loaded.current) {
      loaded.current = true;
      setS(d.production.settings);
      setTitle(d.production.title);
      setIsPublic(d.production.isPublic);
    }
  }, [state.data]);

  const save = useMutation({
    mutationFn: () => api.updateProduction(p.id, { title: title.trim() || p.title, isPublic, ...(s ? { settings: s } : {}) }),
    onSuccess: () => {
      toast.success("Settings saved. They apply from the next shot.");
      patchLists(qc, (items) => items.map((x) => (x.id === p.id ? { ...x, title: title.trim() || x.title, isPublic } : x)));
      void qc.invalidateQueries({ queryKey: qk.productions });
      void qc.invalidateQueries({ queryKey: qk.production(p.id) });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not save the settings."),
  });

  const set = <K extends keyof ProductionSettings>(k: K, v: ProductionSettings[K]) => setS((cur) => (cur ? { ...cur, [k]: v } : cur));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="md" className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Production settings</DialogTitle>
          <DialogDescription>Changes apply to shots the Director has not started yet.</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div>
            <label htmlFor="ps-title" className="mb-1.5 block text-[12.5px] font-medium text-muted">
              Title
            </label>
            <Input id="ps-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </div>

          {state.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-8 rounded-[6px]" />
              <Skeleton className="h-8 rounded-[6px]" />
              <Skeleton className="h-8 rounded-[6px]" />
            </div>
          ) : !s ? (
            <p className="rounded-[6px] border border-border bg-background px-3 py-2.5 text-[13px] text-muted">
              Detailed settings did not load, so only the title and visibility can be changed now.
            </p>
          ) : (
            <>
              <Group title="Audio">
                <Toggle label="Dialogue" checked={s.audio.dialogue} onChange={(v) => set("audio", { ...s.audio, dialogue: v })} />
                <Toggle label="Music" checked={s.audio.music} onChange={(v) => set("audio", { ...s.audio, music: v })} />
                <Toggle label="Sound effects" checked={s.audio.sfx} onChange={(v) => set("audio", { ...s.audio, sfx: v })} />
                <Toggle label="Subtitles" checked={s.audio.subtitles} onChange={(v) => set("audio", { ...s.audio, subtitles: v })} />
              </Group>
              <Group title="Ask me before the Director continues">
                <Toggle label="Story bible" checked={s.checkpoints.approveBible} onChange={(v) => set("checkpoints", { ...s.checkpoints, approveBible: v })} />
                <Toggle label="Storyboard" checked={s.checkpoints.approveStoryboard} onChange={(v) => set("checkpoints", { ...s.checkpoints, approveStoryboard: v })} />
                <Toggle label="Final cut" checked={s.checkpoints.approveCut} onChange={(v) => set("checkpoints", { ...s.checkpoints, approveCut: v })} />
              </Group>
              <Group title="Quality">
                <Toggle label="Check every shot and retry bad ones" checked={s.qa.enabled} onChange={(v) => set("qa", { ...s.qa, enabled: v })} />
                <div className="flex items-center justify-between gap-4 py-1.5">
                  <span className="text-[13.5px]">Shots generated at once</span>
                  <span className="flex w-44 items-center gap-3">
                    <Slider min={1} max={12} step={1} value={[s.concurrency]} onValueChange={([v]) => set("concurrency", v)} aria-label="Shots generated at once" />
                    <span className="t-data w-5 text-right text-[13px]">{s.concurrency}</span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 py-1.5">
                  <span className="text-[13.5px]">Render resolution</span>
                  <Segmented<(typeof RESOLUTIONS)[number]>
                    size="sm"
                    aria-label="Render resolution"
                    value={s.render.resolution}
                    onValueChange={(v) => set("render", { ...s.render, resolution: v })}
                    options={RESOLUTIONS.map((r) => ({ value: r, label: r }))}
                  />
                </div>
              </Group>
            </>
          )}

          <Toggle label="Public: anyone with the link can watch" checked={isPublic} onChange={setIsPublic} />
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save settings
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-1 text-[12.5px] font-medium text-muted">{title}</legend>
      <div className="divide-y divide-border rounded-[6px] border border-border px-3">{children}</div>
    </fieldset>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = React.useId();
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <label htmlFor={id} className="text-[13.5px]">
        {label}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
