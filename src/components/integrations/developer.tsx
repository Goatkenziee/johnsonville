"use client";
/** API keys, MCP install snippets, REST quickstart and embed docs (hub section d/e and /app/developers). */
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Field } from "@/components/create/fields";
import { QueryState } from "@/components/tools/kit";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, toast } from "@/components/ui";
import { api, ApiError, qk } from "@/lib/api/client";
import type { ApiKeyDTO } from "@/lib/api/types";
import { relativeTime } from "@/lib/utils";
import { Card, CopyBlock, Section, useOrigin } from "./parts";

export function ApiKeysPanel({ onCreated }: { onCreated?: (key: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: qk.apiKeys, queryFn: () => api.apiKeys(), retry: false });
  const [creating, setCreating] = React.useState(false);
  const [name, setName] = React.useState("");
  const [fresh, setFresh] = React.useState<{ key: string; name: string } | null>(null);
  const create = useMutation({
    mutationFn: () => api.createApiKey(name.trim() || "My key"),
    onSuccess: (r) => {
      setFresh({ key: r.key, name: r.name });
      setCreating(false);
      setName("");
      onCreated?.(r.key);
      void qc.invalidateQueries({ queryKey: qk.apiKeys });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't create the key."),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeApiKey(id),
    onSuccess: () => {
      toast.success("Key revoked");
      void qc.invalidateQueries({ queryKey: qk.apiKeys });
    },
    onError: () => toast.error("Couldn't revoke the key."),
  });
  const keys = (q.data ?? []).filter((k: ApiKeyDTO) => !k.revokedAt);
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[15px] font-semibold">API keys</h3>
        <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
          <Plus /> Create key
        </Button>
      </div>
      {q.isLoading ? (
        <QueryState loading rows={2} />
      ) : q.isError ? (
        <QueryState error={q.error} onRetry={() => q.refetch()} />
      ) : keys.length === 0 ? (
        <Card className="border-dashed px-5 py-8 text-center">
          <p className="text-[14.5px] font-semibold">No API keys yet</p>
          <p className="mx-auto mt-1 max-w-[44ch] text-sm text-muted">Keys let Claude, scripts and other apps generate on your account. You see the key once, when you create it.</p>
        </Card>
      ) : (
        <ul className="grid gap-px overflow-hidden rounded-[6px] border border-border bg-border">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-surface px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-semibold">{k.name}</p>
                <p className="t-data text-[12.5px] text-subtle">{k.prefix}…</p>
              </div>
              <p className="text-xs text-subtle">
                {k.lastUsedAt ? `Used ${relativeTime(k.lastUsedAt)}` : "Never used"}, created {relativeTime(k.createdAt)}
              </p>
              <Button size="xs" variant="ghost" onClick={() => revoke.mutate(k.id)} disabled={revoke.isPending && revoke.variables === k.id} aria-label={`Revoke ${k.name}`}>
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>Create API key</DialogTitle>
            <DialogDescription>Name it after where it will be used.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Field label="Name" htmlFor="key-name">
              <Input id="key-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Claude Code on my laptop" autoFocus />
            </Field>
            <DialogFooter className="mt-4">
              <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={create.isPending}>
                {create.isPending ? "Creating" : "Create key"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={!!fresh} onOpenChange={(o) => !o && setFresh(null)}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Copy your key now</DialogTitle>
            <DialogDescription>This is the only time it is shown. If you lose it, revoke it and create another.</DialogDescription>
          </DialogHeader>
          {fresh ? <CopyBlock text={fresh.key} label="API key" /> : null}
          <DialogFooter>
            <Button variant="primary" onClick={() => setFresh(null)}>
              I&apos;ve saved it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function useMcpEndpoint() {
  const origin = useOrigin();
  return `${origin || "https://your-studio.example"}/api/mcp/mcp`;
}

export function McpInstall({ keyValue }: { keyValue?: string }) {
  const url = useMcpEndpoint();
  const key = keyValue || "<your-api-key>";
  const cmd = `claude mcp add --transport http cutprint ${url} --header "Authorization: Bearer ${key}"`;
  const desktop = JSON.stringify({ mcpServers: { cutprint: { command: "npx", args: ["-y", "mcp-remote", url, "--header", `Authorization: Bearer ${key}`] } } }, null, 2);
  return (
    <div className="grid gap-4">
      <div>
        <p className="mb-1.5 text-[13px] font-semibold">Endpoint</p>
        <CopyBlock text={url} label="MCP endpoint" />
      </div>
      <div>
        <p className="mb-1.5 text-[13px] font-semibold">Claude Code</p>
        <CopyBlock text={cmd} label="Claude Code command" />
      </div>
      <div>
        <p className="mb-1.5 text-[13px] font-semibold">Claude Desktop</p>
        <p className="mb-1.5 text-xs text-subtle">Add to claude_desktop_config.json, then restart Claude Desktop.</p>
        <CopyBlock text={desktop} label="Claude Desktop config" />
      </div>
      {!keyValue ? <p className="text-xs text-subtle">Replace {"<your-api-key>"} with a key from above. Claude can then list models, generate, and run Director productions on your account.</p> : null}
    </div>
  );
}

export function RestQuickstart({ keyValue }: { keyValue?: string }) {
  const origin = useOrigin() || "https://your-studio.example";
  const key = keyValue || "<your-api-key>";
  const text = `curl ${origin}/api/v1/generations \\
  -H "Authorization: Bearer ${key}" \\
  -H "content-type: application/json" \\
  -d '{"kind":"text-to-image","modelId":"nano-banana-pro","params":{"prompt":"a lighthouse at dusk","aspectRatio":"16:9"}}'`;
  return <CopyBlock text={text} label="curl example" />;
}

export function DeveloperSection() {
  const [key, setKey] = React.useState<string | undefined>();
  return (
    <Section id="developers" title="Claude and developers" lede="Let Claude drive the studio, or call the REST API from your own code. Both use the same API keys and the same credits.">
      <div className="grid gap-8 lg:grid-cols-2">
        <ApiKeysPanel onCreated={setKey} />
        <div className="grid content-start gap-6">
          <div>
            <h3 className="mb-3 text-[15px] font-semibold">Connect Claude</h3>
            <McpInstall keyValue={key} />
          </div>
          <div>
            <h3 className="mb-3 text-[15px] font-semibold">REST quickstart</h3>
            <RestQuickstart keyValue={key} />
            <p className="mt-2 text-xs text-subtle">
              Full reference in the <Link href="/docs#api" className="text-grade hover:underline">API docs</Link>.
            </p>
          </div>
        </div>
      </div>
    </Section>
  );
}

export function EmbedSection() {
  const origin = useOrigin() || "https://your-studio.example";
  const snippet = `<iframe src="${origin}/embed/<production-id>" width="960" height="402" allow="autoplay; fullscreen" style="border:0;aspect-ratio:2.39/1"></iframe>`;
  return (
    <Section id="embeds" title="Webhooks and embeds" lede="Put a live channel or finished film on any page, and get notified when work completes.">
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="mb-1.5 text-[15px] font-semibold">Embed a channel</h3>
          <p className="mb-3 text-[13.5px] text-muted">Open a production, make it public, and use its id. The player is chromeless and keeps playing as new episodes air.</p>
          <CopyBlock text={snippet} label="Embed code" />
        </div>
        <div>
          <h3 className="mb-1.5 text-[15px] font-semibold">Webhooks</h3>
          <p className="mb-3 text-[13.5px] text-muted">Provider callbacks are handled for you. To react to your own generations, poll <code className="t-data">GET /api/v1/generations/:id</code> or subscribe to the live event stream at <code className="t-data">/api/events</code>.</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href="/docs">Read the docs</Link>
            </Button>
            <Button asChild size="sm" variant="ghost">
              <Link href="/app/channels">Your channels</Link>
            </Button>
          </div>
        </div>
      </div>
    </Section>
  );
}
