"use client";
/** Integrations hub, section (c): model provider keys (BYOK). */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button, Input, Label, toast } from "@/components/ui";
import { QueryState } from "@/components/tools/kit";
import { api, ApiError, qk } from "@/lib/api/client";
import type { CredentialDTO } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { Card, HealthTag, Monogram, Section, type Health } from "./parts";

export function ProvidersSection() {
  const q = useQuery({ queryKey: qk.credentials, queryFn: () => api.credentials(), retry: false });
  return (
    <Section
      id="providers"
      title="Model providers"
      lede="Bring your own key and generations on that provider run on your account, so no credits are charged. Keys are encrypted and never shown again after saving."
    >
      {q.isLoading ? (
        <QueryState loading rows={3} />
      ) : q.isError ? (
        <QueryState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <Card className="px-6 py-10 text-center text-sm text-muted">No providers are configurable on this server.</Card>
      ) : (
        <ul className="grid gap-2 lg:grid-cols-2">
          {q.data.map((c) => (
            <li key={c.provider}>
              <ProviderCard c={c} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function healthOf(c: CredentialDTO): Health {
  if (c.configured) return c.status === "error" ? "attention" : "connected";
  return "off";
}

function ProviderCard({ c }: { c: CredentialDTO }) {
  const qc = useQueryClient();
  const [vals, setVals] = React.useState<Record<string, string>>({});
  const [testMsg, setTestMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.credentials });
    // An ElevenLabs key changes which voices the voice picker offers.
    void qc.invalidateQueries({ queryKey: qk.voices });
  };
  const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : "That didn't work. Try again.");
  const missing = c.fields.filter((f) => !f.optional && !vals[f.key]?.trim());
  const save = useMutation({
    mutationFn: () => api.saveCredential(c.provider, Object.fromEntries(Object.entries(vals).filter(([, v]) => v.trim()))),
    onSuccess: () => {
      toast.success(`${c.label} key saved`);
      setVals({});
      setTestMsg(null);
      refresh();
    },
    onError: fail,
  });
  const test = useMutation({
    mutationFn: () => api.testCredential(c.provider),
    onSuccess: (r) => {
      setTestMsg({ ok: r.ok, text: r.message ?? (r.ok ? "Key works." : "The provider rejected the key.") });
      refresh();
    },
    onError: fail,
  });
  const remove = useMutation({ mutationFn: () => api.deleteCredential(c.provider), onSuccess: () => { toast.success(`${c.label} key removed`); setTestMsg(null); refresh(); }, onError: fail });
  const health = healthOf(c);
  return (
    <Card className="flex h-full flex-col gap-4 p-4">
      <div className="flex items-start gap-3">
        <Monogram name={c.label} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <h3 className="text-[15px] font-semibold">{c.label}</h3>
            <HealthTag health={health} label={c.configured ? (c.status === "ok" ? "Your key works" : c.status === "error" ? "Key needs attention" : "Your key is saved") : undefined} />
            {c.platformAvailable ? <span className="rounded-[4px] border border-border-strong px-1.5 py-0.5 text-[11px] font-medium text-muted">Platform key active</span> : null}
          </div>
          <p className="mt-1 text-[13px] leading-snug text-muted">{c.description}</p>
          <p className="mt-1.5 flex flex-wrap gap-x-4 text-xs">
            <a href={c.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-grade hover:underline">
              Get a key <ExternalLink className="size-3" aria-hidden />
            </a>
            {c.docsUrl ? (
              <a href={c.docsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-grade hover:underline">
                Docs <ExternalLink className="size-3" aria-hidden />
              </a>
            ) : null}
          </p>
        </div>
      </div>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!missing.length) save.mutate();
        }}
      >
        {c.fields.map((f) => (
          <div key={f.key} className="grid gap-1.5">
            <Label htmlFor={`${c.provider}-${f.key}`} className="flex items-baseline justify-between text-[12.5px] font-semibold">
              {f.label}
              {f.optional ? <span className="text-xs font-normal text-subtle">Optional</span> : null}
            </Label>
            <Input
              id={`${c.provider}-${f.key}`}
              type={f.secret ? "password" : "text"}
              autoComplete="off"
              spellCheck={false}
              value={vals[f.key] ?? ""}
              onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))}
              placeholder={c.configured && f.secret ? (c.hint ?? "Saved") : f.placeholder}
            />
            {f.help ? <p className="text-xs text-subtle">{f.help}</p> : null}
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" variant="secondary" disabled={!!missing.length || save.isPending}>
            {save.isPending ? <Loader2 className="animate-spin" /> : null} Save
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={!c.configured || test.isPending} onClick={() => test.mutate()}>
            {test.isPending ? <Loader2 className="animate-spin" /> : null} Test
          </Button>
          {c.configured ? (
            <Button type="button" size="sm" variant="ghost" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Remove
            </Button>
          ) : null}
        </div>
      </form>
      {testMsg || c.statusMessage ? (
        <p role="status" className={cn("text-[12.5px]", (testMsg ? testMsg.ok : c.status !== "error") ? "text-success" : "text-warning")}>
          {testMsg?.text ?? c.statusMessage}
        </p>
      ) : null}
      <p className="mt-auto border-t border-border pt-3 text-xs text-subtle">
        {c.configured ? "Your key is used first, so these generations cost no credits." : c.platformAvailable ? "Works without your key using credits. Add yours to stop paying credits." : "Add your key to use this provider."}
      </p>
    </Card>
  );
}
