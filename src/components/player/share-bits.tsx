"use client";
import * as React from "react";
import { Check, Copy } from "lucide-react";
import { Button, toast } from "@/components/ui";
import { cn } from "@/lib/utils";

const noopSubscribe = () => () => {};
/** window.location.origin on the client, empty during SSR. */
export function useOrigin(): string {
  return React.useSyncExternalStore(noopSubscribe, () => window.location.origin, () => "");
}

export function useCopy() {
  const [copied, setCopied] = React.useState<string | null>(null);
  const copy = React.useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1600);
    } catch {
      toast.error("Could not copy. Select the text and copy it by hand.");
    }
  }, []);
  return { copied, copy };
}

export function embedSnippet(origin: string, key: string, title: string): string {
  return `<iframe src="${origin}/embed/${key}" title="${title.replace(/"/g, "&quot;")}" width="960" height="540" style="border:0;max-width:100%" allow="autoplay; fullscreen" allowfullscreen></iframe>`;
}

export function CopyRow({ label, value, copied, onCopy, multiline }: { label: string; value: string; copied: boolean; onCopy: () => void; multiline?: boolean }) {
  return (
    <div>
      <div className="mb-1 text-xs text-muted">{label}</div>
      <div className="flex items-start gap-1.5">
        <code className={cn("block min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-[11.5px] text-muted", multiline ? "line-clamp-3 break-all" : "truncate")}>{value}</code>
        <Button variant="secondary" size="icon-sm" onClick={onCopy} aria-label={`Copy ${label.toLowerCase()}`}>
          {copied ? <Check className="text-success" /> : <Copy />}
        </Button>
      </div>
    </div>
  );
}

