"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Segmented, Textarea, toast } from "@/components/ui";
import { ReadinessPanel, type ReadinessMode } from "@/components/director/readiness-panel";
import { ApiError, api, qk } from "@/lib/api/client";
import type { FormatDTO, ReadinessDTO } from "@/lib/api/types";
import type { ProductionMode, QualityTier } from "@/lib/director/schema";
import { formatCredits } from "@/lib/utils";
import { fmtSec } from "./format-parts";

const LENGTHS = [30, 60, 90, 180, 300, 600];

export function ProducePanel({ format }: { format: FormatDTO }) {
  const router = useRouter();
  const qc = useQueryClient();
  const spec = format.spec;
  const typical = spec ? Math.round(spec.length.typicalSec) : 60;
  const [mode, setMode] = React.useState<ProductionMode>("one_shot");
  const [seconds, setSeconds] = React.useState(typical);
  const [tier, setTier] = React.useState<QualityTier>("standard");
  const [premise, setPremise] = React.useState("");
  const [episodes, setEpisodes] = React.useState("6");
  const [data, setData] = React.useState<ReadinessDTO | null>(null);
  const [stale, setStale] = React.useState(false);
  const onReadiness = React.useCallback((d: ReadinessDTO | null, _pending: boolean, isStale: boolean) => {
    setData(d);
    setStale(isStale);
  }, []);

  const lengths = React.useMemo(() => Array.from(new Set([...LENGTHS, typical])).sort((a, b) => a - b), [typical]);
  const rMode: ReadinessMode = mode === "one_shot" ? (seconds <= 90 ? "short" : "film") : "series";

  const produce = useMutation({
    mutationFn: () =>
      api.produceFormat(format.id, {
        prompt: premise.trim() || `An original story in the ${format.name} format.`,
        mode,
        targetEpisodeSeconds: seconds,
        qualityTier: tier,
        aspectRatio: spec?.aspectRatio,
        maxEpisodes: mode === "series" ? Math.max(1, Number(episodes) || 6) : null,
      }),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: qk.productions });
      toast.success("Production started. The Director is writing the first episode.");
      router.push(`/app/director/${p.id}`);
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not start the production."),
  });

  // No price on the button while a changed choice is being re-estimated.
  const credits = data && !stale ? Math.round(data.estimate.credits) : null;

  return (
    <div className="space-y-1">
      <section className="rounded-[6px] border border-border bg-surface" aria-label="Produce in this format">
        <h2 className="border-b border-border px-4 py-3 text-[15px] font-semibold">Produce in this format</h2>
        <div className="space-y-4 p-4">
          <Field label="Mode">
            <Segmented<ProductionMode>
              aria-label="Production mode"
              value={mode}
              onValueChange={setMode}
              className="w-full [&>*]:flex-1"
              options={[
                { value: "one_shot", label: "One film" },
                { value: "series", label: "Series" },
                { value: "infinite", label: "Endless channel" },
              ]}
            />
            <Hint>
              {mode === "one_shot" ? "One finished episode." : mode === "series" ? "A set number of episodes that continue the story." : "The Director keeps writing and airing episodes until you stop it."}
            </Hint>
          </Field>

          <Field label="Episode length">
            <Segmented<string>
              aria-label="Episode length"
              size="sm"
              value={String(seconds)}
              onValueChange={(v) => setSeconds(Number(v))}
              options={lengths.map((s) => ({ value: String(s), label: <span className="t-data">{fmtSec(s)}</span>, title: s === typical ? "Typical length for this format" : undefined }))}
            />
          </Field>

          {mode === "series" ? (
            <Field label="Episodes">
              <Input type="number" inputMode="numeric" min={1} max={1000} value={episodes} onChange={(e) => setEpisodes(e.target.value)} aria-label="Number of episodes" className="t-data w-24" />
            </Field>
          ) : null}

          <Field label="Quality">
            <Segmented<QualityTier>
              aria-label="Quality"
              value={tier}
              onValueChange={setTier}
              className="w-full [&>*]:flex-1"
              options={[
                { value: "draft", label: "Draft", title: "Fastest and cheapest models" },
                { value: "standard", label: "Standard" },
                { value: "premium", label: "Premium", title: "Best available models" },
              ]}
            />
          </Field>

          <Field label="Premise (optional)" htmlFor="fmt-premise">
            <Textarea
              id="fmt-premise"
              rows={3}
              maxLength={2000}
              value={premise}
              onChange={(e) => setPremise(e.target.value)}
              placeholder={spec?.loglinePattern ?? "What is the first episode about?"}
              className="min-h-[84px] resize-none"
            />
            <Hint>Leave it empty and the Director invents the first story from the format.</Hint>
          </Field>
        </div>
      </section>

      <ReadinessPanel mode={rMode} minutes={seconds / 60} formatId={format.id} qualityTier={tier} onData={onReadiness} />

      <Button
        variant="primary"
        size="lg"
        className="w-full"
        loading={produce.isPending}
        disabled={!spec || format.status !== "ready"}
        onClick={() => produce.mutate()}
      >
        {credits !== null ? `Start production, about ${formatCredits(credits)} credits` : "Start production"}
      </Button>
      {data && data.summary.missing + data.summary.offline > 0 ? (
        <p className="px-1 pt-1 text-[12.5px] text-muted">Steps without a real model run as an offline preview. You can add keys later and re-shoot.</p>
      ) : null}
    </div>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-[12.5px] font-medium text-muted">
        {label}
      </label>
      {children}
    </div>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="mt-1.5 text-[12.5px] text-subtle">{children}</p>;
}
