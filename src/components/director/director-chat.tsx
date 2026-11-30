"use client";
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowUp, Check, Loader2 } from "lucide-react";
import { api, ApiError, qk } from "@/lib/api/client";
import type { ProductionMessageDTO, ProductionStateDTO } from "@/lib/api/types";
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Tooltip, toast } from "@/components/ui";
import { cn } from "@/lib/utils";
import { STATUS_LABEL, TONE_DOT } from "./labels";

type Scope = "next_episode" | "current_episode" | "remaining_shots";
const SCOPES: Array<{ value: Scope; label: string }> = [
  { value: "next_episode", label: "Next episode" },
  { value: "remaining_shots", label: "Remaining shots" },
  { value: "current_episode", label: "Current episode" },
];

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Director chat in screenplay format plus the steering composer. */
export function DirectorChat({ state }: { state: ProductionStateDTO }) {
  const qc = useQueryClient();
  const { production, isOwner } = state;
  const [text, setText] = React.useState("");
  const [scope, setScope] = React.useState<Scope>("next_episode");
  const [pending, setPending] = React.useState<ProductionMessageDTO[]>([]);
  const logRef = React.useRef<HTMLDivElement>(null);
  const status = STATUS_LABEL[production.status];

  const messages = React.useMemo(() => {
    const seen = new Set(state.messages.map((m) => m.content));
    return [...state.messages, ...pending.filter((p) => !seen.has(p.content))];
  }, [state.messages, pending]);

  React.useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const send = useMutation({
    mutationFn: (v: { message: string; scope: Scope }) => api.steer(production.id, v.message, v.scope),
    onMutate: (v) => {
      setPending((p) => [...p, { id: `tmp-${Date.now()}`, role: "user", kind: "steer", content: v.message, data: null, createdAt: new Date().toISOString() }]);
      setText("");
    },
    onSuccess: () => {
      setPending([]);
      void qc.invalidateQueries({ queryKey: qk.production(production.id) });
    },
    onError: (e, v) => {
      setPending([]);
      setText(v.message);
      toast.error(e instanceof ApiError ? e.message : "The Director did not get that. Try again.");
    },
  });

  const submit = () => {
    const message = text.trim();
    if (!message || send.isPending || !isOwner) return;
    send.mutate({ message, scope });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-[15px] font-semibold text-fg">Director</h2>
        <span className="flex min-w-0 items-center gap-2 text-xs text-muted">
          <span className={cn("size-1.5 flex-none rounded-full", TONE_DOT[status.tone], status.tone === "run" && "animate-pulse")} aria-hidden />
          <span className="truncate">{production.statusMessage ?? status.label}</span>
        </span>
      </div>

      <div ref={logRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4" role="log" aria-live="polite" aria-label="Director conversation">
        {messages.length === 0 ? (
          <p className="text-[13px] leading-relaxed text-subtle">The Director reports here as it works. Tell it what to change at any time, for example &ldquo;Make episode 2 rainier&rdquo; or &ldquo;Hold on the lighthouse keeper longer&rdquo;.</p>
        ) : (
          <ol className="space-y-4">
            {messages.map((m) => (
              <MessageLine key={m.id} m={m} />
            ))}
          </ol>
        )}
      </div>

      <div className="border-t border-border p-3">
        <label htmlFor="steer" className="sr-only">
          Tell the Director what to change
        </label>
        <textarea
          id="steer"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
          rows={3}
          disabled={!isOwner}
          placeholder={isOwner ? "Tell the Director what to change, like “Hold on Agnes longer in the last shot”" : "Only the owner can steer this production."}
          className="t-script w-full resize-none rounded-md border border-border bg-surface p-3 text-[13.5px] leading-relaxed text-fg placeholder:text-subtle focus-visible:border-grade focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        />
        <div className="mt-2 flex items-center gap-2">
          <Select value={scope} onValueChange={(v) => setScope(v as Scope)} disabled={!isOwner}>
            <SelectTrigger aria-label="Apply to" className="h-8 w-auto min-w-0 flex-1 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SCOPES.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  Applies to: {s.label.toLowerCase()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Tooltip content={!isOwner ? "Only the owner can steer" : !text.trim() ? "Write a note first" : "Send (Cmd+Enter)"}>
            <span>
              <Button variant="secondary" size="sm" onClick={submit} loading={send.isPending} disabled={!text.trim() || !isOwner}>
                <ArrowUp /> Send
              </Button>
            </span>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}

function MessageLine({ m }: { m: ProductionMessageDTO }) {
  const isAction = m.kind === "action" || m.kind === "milestone" || m.kind === "status";
  if (m.kind === "error") {
    return (
      <li className="flex items-start gap-2 text-[13px] leading-snug text-danger">
        <AlertTriangle className="mt-0.5 size-3.5 flex-none" aria-hidden />
        <span>{m.content}</span>
      </li>
    );
  }
  if (isAction) {
    const done = m.kind === "milestone" || (m.data && (m.data as { done?: boolean }).done !== false && m.kind !== "status");
    return (
      <li className="flex items-start gap-2 border-t border-border pt-3 text-[13px] leading-snug text-muted first:border-t-0 first:pt-0">
        {done ? <Check className="mt-0.5 size-3.5 flex-none text-success" aria-hidden /> : <Loader2 className="mt-0.5 size-3.5 flex-none animate-spin text-accent motion-reduce:animate-none" aria-hidden />}
        <span>{m.content}</span>
      </li>
    );
  }
  const you = m.role === "user";
  return (
    <li className="text-center">
      <div className="t-script text-[11.5px] font-bold tracking-wide text-muted">
        {you ? "YOU" : m.role === "system" ? "SYSTEM" : "DIRECTOR"} <span className="ml-1 font-normal text-subtle">{clock(m.createdAt)}</span>
      </div>
      <p className={cn("t-script mx-auto mt-1 max-w-[30ch] whitespace-pre-wrap text-left text-[13.5px] leading-relaxed", you ? "text-fg" : "text-fg/90")}>{m.content}</p>
    </li>
  );
}
