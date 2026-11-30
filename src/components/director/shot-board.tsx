"use client";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { api, ApiError, qk } from "@/lib/api/client";
import type { EpisodeDTO, ProductionStateDTO, ShotDTO } from "@/lib/api/types";
import { PrintFrame } from "@/components/media/print-frame";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Segmented,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  Tooltip,
  toast,
} from "@/components/ui";
import { cn, formatDuration } from "@/lib/utils";
import { SHOT_STATUS, cssAspect, lastScore, shotLabel, shotThumb } from "./labels";

type Filter = "all" | "needs" | "failed";

function sceneHeading(ep: EpisodeDTO | undefined, shot: ShotDTO): string {
  const scene = ep?.script?.scenes.find((s) => s.index === shot.spec.sceneIndex);
  return scene?.heading ?? shot.spec.shotSize.replace(/_/g, " ");
}

/** Row per shot of the selected episode: thumbnail, slug + action, model, QA, attempts, retry. */
export function ShotBoard({
  state,
  episode,
  selectedShotId,
  onSelect,
}: {
  state: ProductionStateDTO;
  episode: EpisodeDTO | null;
  selectedShotId: string | null;
  onSelect: (id: string) => void;
}) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const [retry, setRetry] = React.useState<ShotDTO | null>(null);
  const ep = episode ?? undefined;
  const shots = React.useMemo(
    () => state.shots.filter((s) => (ep ? s.episodeId === ep.id : true)).sort((a, b) => a.index - b.index),
    [state.shots, ep],
  );
  const printed = shots.filter((s) => s.status === "ready").length;
  const needs = shots.filter((s) => s.status === "failed" || (lastScore(s) !== null && (lastScore(s) ?? 10) < 6)).length;
  const visible = shots.filter((s) => (filter === "all" ? true : filter === "failed" ? s.status === "failed" : s.status === "failed" || (lastScore(s) ?? 10) < 6));
  const aspect = cssAspect(state.production.aspectRatio);

  return (
    <section aria-labelledby="shots-h" className="border-t border-border">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <h2 id="shots-h" className="text-[15px] font-semibold text-fg">
          {ep ? `Episode ${ep.index + 1} shots` : "Shots"}
          {shots.length ? <span className="ml-2 text-[13px] font-normal text-muted">{printed} of {shots.length} ready</span> : null}
        </h2>
        {shots.length ? (
          <Segmented<Filter>
            aria-label="Filter shots"
            size="sm"
            value={filter}
            onValueChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "needs", label: needs ? `Needs you ${needs}` : "Needs you" },
              { value: "failed", label: "Failed" },
            ]}
          />
        ) : null}
      </div>

      {shots.length === 0 ? (
        <p className="px-4 pb-6 text-[13px] text-subtle">
          {ep ? "The shot list appears here once the Director has written this episode's script." : "No episode yet. Shots appear here as the Director plans them."}
        </p>
      ) : visible.length === 0 ? (
        <p className="px-4 pb-6 text-[13px] text-subtle">Nothing in this filter.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {visible.map((s) => (
            <ShotRow
              key={s.id}
              shot={s}
              label={shotLabel(s, ep?.index ?? 0)}
              heading={sceneHeading(ep, s)}
              aspect={aspect}
              selected={s.id === selectedShotId}
              canRetry={state.isOwner}
              onSelect={() => onSelect(s.id)}
              onRetry={() => setRetry(s)}
            />
          ))}
        </ul>
      )}
      <RetryDialog shot={retry} productionId={state.production.id} onClose={() => setRetry(null)} />
    </section>
  );
}

function ShotRow({
  shot,
  label,
  heading,
  aspect,
  selected,
  canRetry,
  onSelect,
  onRetry,
}: {
  shot: ShotDTO;
  label: string;
  heading: string;
  aspect: string;
  selected: boolean;
  canRetry: boolean;
  onSelect: () => void;
  onRetry: () => void;
}) {
  const st = SHOT_STATUS[shot.status];
  const thumb = shotThumb(shot);
  const score = lastScore(shot);
  const verdict = shot.qa[shot.qa.length - 1];
  const working = st.state === "developing";
  return (
    <li
      className={cn(
        "grid grid-cols-[44px_96px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-4 py-2.5 sm:grid-cols-[44px_96px_minmax(0,1fr)_120px_150px_auto]",
        selected && "bg-grade/[0.06] shadow-[inset_2px_0_0_var(--color-grade)]",
      )}
    >
      <button type="button" onClick={onSelect} aria-pressed={selected} aria-label={`Select shot ${label}`} className="t-data text-left text-[12.5px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {label}
      </button>
      <PrintFrame
        state={st.state}
        progress={st.progress}
        imageSrc={thumb.image}
        videoSrc={st.state === "printed" ? thumb.video : null}
        aspect={aspect}
        grain={false}
        ngMessage={false}
        badge={shot.durationMs ? formatDuration(shot.durationMs) : `${shot.spec.durationSec}s`}
        className="w-24 rounded-[4px]"
      />
      <button type="button" onClick={onSelect} className="min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="t-slug block truncate text-[12px] font-bold uppercase tracking-wide text-fg">{heading}</span>
        <span className="t-script block truncate text-[12.5px] text-muted" title={shot.spec.action}>
          {shot.spec.action}
        </span>
      </button>
      <div className="col-span-3 grid grid-cols-[44px_1fr] gap-x-3 sm:col-span-1 sm:block">
        <span className="sm:hidden" />
        <div className="min-w-0 text-[12.5px]">
          <div className="truncate text-fg">{shot.modelId ?? "Auto"}</div>
          <div className="text-muted">{shot.spec.durationSec} s{shot.spec.dialogue.length ? ", dialogue" : ""}</div>
        </div>
      </div>
      <div className="col-span-3 flex items-center gap-2 pl-[56px] text-[12.5px] sm:col-span-1 sm:pl-0">
        <div className="min-w-0">
          <div className={cn("truncate font-medium", shot.status === "failed" ? "text-danger" : working ? "text-accent" : "text-fg")}>
            {st.label}
            {working ? ` ${Math.round(st.progress * 100)}%` : ""}
          </div>
          <div className="truncate text-muted">
            {score !== null ? (
              <Tooltip
                content={
                  verdict ? (
                    <div className="max-w-xs space-y-1 text-xs">
                      <div>
                        Score {verdict.score.toFixed(1)}: matches the brief {verdict.adherence.toFixed(1)}, consistency {verdict.consistency.toFixed(1)}, technical {verdict.technical.toFixed(1)}
                      </div>
                      {verdict.issues.length ? (
                        <ul className="list-disc pl-4">
                          {verdict.issues.map((i, k) => (
                            <li key={k}>{i}</li>
                          ))}
                        </ul>
                      ) : (
                        <div>No issues found.</div>
                      )}
                    </div>
                  ) : null
                }
              >
                <span className="cursor-help underline decoration-dotted underline-offset-2">
                  Check {score.toFixed(1)}
                  {verdict?.issues.length ? ` (${verdict.issues.length} ${verdict.issues.length === 1 ? "issue" : "issues"})` : ""}
                </span>
              </Tooltip>
            ) : shot.error ? (
              <span className="inline-flex items-center gap-1 text-danger" title={shot.error}>
                <AlertTriangle className="size-3" aria-hidden /> {shot.error}
              </span>
            ) : (
              "Not checked yet"
            )}
            {shot.attempts > 1 ? `, take ${shot.attempts}` : ""}
          </div>
        </div>
      </div>
      <div className="col-span-3 flex justify-end sm:col-span-1">
        <Tooltip content={canRetry ? null : "Only the owner can reshoot"}>
          <span>
            <Button
              variant="outline"
              size="xs"
              onClick={onRetry}
              disabled={!canRetry || shot.status === "pending" || shot.status === "keyframing" || shot.status === "animating"}
            >
              <RotateCcw /> Retry
            </Button>
          </span>
        </Tooltip>
      </div>
    </li>
  );
}

function RetryDialog({ shot, productionId, onClose }: { shot: ShotDTO | null; productionId: string; onClose: () => void }) {
  return (
    <Dialog open={!!shot} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">{shot ? <RetryForm key={shot.id + shot.attempts} shot={shot} productionId={productionId} onClose={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}

function RetryForm({ shot, productionId, onClose }: { shot: ShotDTO; productionId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const last = shot.qa[shot.qa.length - 1];
  const [videoPrompt, setVideoPrompt] = React.useState(last?.revisedVideoPrompt ?? shot.spec.videoPrompt);
  const [keyframePrompt, setKeyframePrompt] = React.useState(last?.revisedKeyframePrompt ?? shot.spec.keyframePrompt);
  const [modelId, setModelId] = React.useState(shot.modelId ?? "auto");
  const [redoKeyframe, setRedoKeyframe] = React.useState<"keep" | "redo">("keep");
  const models = useQuery({ queryKey: qk.models({ modality: "video" }), queryFn: () => api.models({ modality: "video" }), staleTime: 60_000, enabled: true });

  const regen = useMutation({
    mutationFn: () =>
      api.regenerateShot(shot.id, {
        videoPrompt: videoPrompt.trim() || undefined,
        keyframePrompt: redoKeyframe === "redo" ? keyframePrompt.trim() || undefined : undefined,
        modelId: modelId === "auto" ? undefined : modelId,
      }),
    onSuccess: () => {
      toast.success("Reshooting this shot");
      void qc.invalidateQueries({ queryKey: qk.production(productionId) });
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not retry this shot."),
  });

  return (
    <>
        <DialogHeader>
          <DialogTitle>Retry this shot</DialogTitle>
          <DialogDescription>Edit the prompts if the last take went wrong. Failed takes are not billed.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {shot?.qa.length ? (
            <div className="rounded-md border border-border bg-surface p-3 text-[13px] text-muted">
              <span className="font-medium text-fg">Last check:</span> {shot.qa[shot.qa.length - 1].notes}
            </div>
          ) : null}
          <div className="grid gap-1.5">
            <Label htmlFor="rt-video">Video prompt</Label>
            <Textarea id="rt-video" rows={4} value={videoPrompt} onChange={(e) => setVideoPrompt(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label>Keyframe</Label>
            <Segmented<"keep" | "redo">
              aria-label="Keyframe"
              size="sm"
              value={redoKeyframe}
              onValueChange={setRedoKeyframe}
              options={[
                { value: "keep", label: "Keep the keyframe" },
                { value: "redo", label: "Make a new keyframe" },
              ]}
            />
            {redoKeyframe === "redo" ? <Textarea aria-label="Keyframe prompt" rows={3} value={keyframePrompt} onChange={(e) => setKeyframePrompt(e.target.value)} /> : null}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="rt-model">Video model</Label>
            <Select value={modelId} onValueChange={setModelId}>
              <SelectTrigger id="rt-model">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Let the Director choose</SelectItem>
                {(models.data ?? []).map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={regen.isPending} onClick={() => regen.mutate()} disabled={!videoPrompt.trim()}>
            Retry shot
          </Button>
        </DialogFooter>
    </>
  );
}
