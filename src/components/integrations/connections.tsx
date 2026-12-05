"use client";
/** Integrations hub, sections (a) accounts and (b) MCP servers. */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Field, Seg } from "@/components/create/fields";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Switch, toast } from "@/components/ui";
import { QueryState } from "@/components/tools/kit";
import { api, ApiError, qk } from "@/lib/api/client";
import type { McpConnectionDTO } from "@/lib/api/types";
import { relativeTime } from "@/lib/utils";
import { Card, HealthTag, Monogram, Section, type Health } from "./parts";

const HIGGS_URL = "https://mcp.higgsfield.ai/mcp";
const isHiggs = (c: McpConnectionDTO) => /(^|\.)higgsfield\.ai$/i.test(safeHost(c.url));
function safeHost(u: string) {
  try {
    return new URL(u).hostname;
  } catch {
    return "";
  }
}
const healthOf = (c: McpConnectionDTO): Health => (c.status === "connected" ? "connected" : c.status === "error" ? "attention" : "off");

export function useConnections() {
  return useQuery({ queryKey: qk.mcp, queryFn: () => api.mcpConnections(), retry: false });
}

function useConnectionActions() {
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.mcp });
  const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : "That didn't work. Try again.");
  return {
    remove: useMutation({ mutationFn: (id: string) => api.deleteMcpConnection(id), onSuccess: () => { toast.success("Disconnected"); refresh(); }, onError: fail }),
    sync: useMutation({ mutationFn: (id: string) => api.syncMcpConnection(id), onSuccess: (c) => { toast.success(`${c.toolCount} tools found`); refresh(); }, onError: fail }),
    toggle: useMutation({ mutationFn: (v: { id: string; on: boolean }) => api.updateMcpConnection(v.id, { useForGeneration: v.on }), onSuccess: refresh, onError: fail }),
  };
}

export function AccountsSection() {
  const q = useConnections();
  const actions = useConnectionActions();
  const models = useQuery({ queryKey: qk.models({}), queryFn: () => api.models(), staleTime: 5 * 60_000 });
  const higgs = q.data?.find(isHiggs) ?? null;
  const connect = useMutation({
    mutationFn: async () => {
      const c = higgs ?? (await api.createMcpConnection({ name: "Higgsfield", url: HIGGS_URL, authType: "oauth" }));
      window.location.assign(api.mcpAuthorizeUrl(c.id));
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't start the connection. Try again."),
  });
  const unlocked = (models.data ?? []).filter((m) => m.providers.includes("mcp") || m.providers.includes("higgsfield"));
  const state: Health = higgs ? healthOf(higgs) : "off";

  return (
    <Section id="accounts" title="Accounts" lede="Use the credits and models from a subscription you already pay for. Results land in your library like any other generation.">
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start gap-4">
          <Monogram name="Higgsfield" className="size-11 text-[15px]" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="text-[16px] font-semibold">Higgsfield account</h3>
              <HealthTag health={state} label={higgs?.status === "pending" ? "Sign-in not finished" : undefined} />
            </div>
            <p className="mt-1 max-w-[62ch] text-[13.5px] leading-relaxed text-muted">
              Sign in with Higgsfield once. Models from your own plan (Seedance, Kling, Veo, Nano Banana, Soul, Cinema Studio) appear in every model picker and run on your Higgsfield credits, so we charge nothing.
            </p>
            {higgs?.status === "error" ? <p className="mt-2 text-[13px] text-warning">{higgs.statusMessage ?? "The connection needs to be authorized again."}</p> : null}
            {higgs?.status === "connected" ? (
              <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-[13px]">
                <div>
                  <dt className="text-subtle">Tools</dt>
                  <dd className="t-data text-[15px] font-semibold">{higgs.toolCount}</dd>
                </div>
                <div>
                  <dt className="text-subtle">Models unlocked</dt>
                  <dd className="t-data text-[15px] font-semibold">{models.isLoading ? "…" : unlocked.length}</dd>
                </div>
                <div>
                  <dt className="text-subtle">Last synced</dt>
                  <dd className="text-[13.5px] font-medium">{higgs.lastSyncedAt ? relativeTime(higgs.lastSyncedAt) : "Never"}</dd>
                </div>
              </dl>
            ) : null}
            {higgs?.status === "connected" && unlocked.length ? <p className="mt-3 line-clamp-2 text-[12.5px] text-subtle">{unlocked.slice(0, 12).map((m) => m.name).join(", ")}{unlocked.length > 12 ? ` and ${unlocked.length - 12} more` : ""}</p> : null}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {higgs?.status === "connected" ? (
              <>
                <Button size="sm" variant="outline" onClick={() => actions.sync.mutate(higgs.id)} disabled={actions.sync.isPending}>
                  {actions.sync.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Sync
                </Button>
                <Button size="sm" variant="ghost" onClick={() => actions.remove.mutate(higgs.id)} disabled={actions.remove.isPending}>
                  Disconnect
                </Button>
              </>
            ) : (
              <>
                <Button variant="primary" onClick={() => connect.mutate()} disabled={connect.isPending || q.isLoading}>
                  {connect.isPending ? <Loader2 className="animate-spin" /> : null}
                  {higgs ? "Finish connecting" : "Connect your Higgsfield account"}
                </Button>
                {higgs ? (
                  <Button size="sm" variant="ghost" onClick={() => actions.remove.mutate(higgs.id)}>
                    Remove
                  </Button>
                ) : null}
              </>
            )}
          </div>
        </div>
        {q.isError ? <div className="mt-4"><QueryState error={q.error} onRetry={() => q.refetch()} /></div> : null}
      </Card>
    </Section>
  );
}

export function McpSection() {
  const q = useConnections();
  const actions = useConnectionActions();
  const [adding, setAdding] = React.useState(false);
  const servers = (q.data ?? []).filter((c) => !isHiggs(c));
  return (
    <Section
      id="mcp"
      title="MCP servers"
      lede="Connect any Model Context Protocol server. Its tools can be used as generation models, and sync keeps the tool list current."
      actions={
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus /> Add server
        </Button>
      }
    >
      {q.isLoading ? (
        <QueryState loading rows={2} />
      ) : q.isError ? (
        <QueryState error={q.error} onRetry={() => q.refetch()} />
      ) : servers.length === 0 ? (
        <Card className="border-dashed px-6 py-10 text-center">
          <p className="text-[15px] font-semibold">No MCP servers yet</p>
          <p className="mx-auto mt-1 max-w-[46ch] text-sm text-muted">Add a server URL and choose how it authenticates. Servers that expose image, video or audio tools show up as models.</p>
          <Button className="mt-4" size="sm" variant="secondary" onClick={() => setAdding(true)}>
            <Plus /> Add your first server
          </Button>
        </Card>
      ) : (
        <ul className="grid gap-2">
          {servers.map((c) => (
            <li key={c.id}>
              <ServerRow c={c} actions={actions} />
            </li>
          ))}
        </ul>
      )}
      {adding ? <AddServerDialog onClose={() => setAdding(false)} /> : null}
    </Section>
  );
}

function ServerRow({ c, actions }: { c: McpConnectionDTO; actions: ReturnType<typeof useConnectionActions> }) {
  const [open, setOpen] = React.useState(false);
  const qc = useQueryClient();
  const reauth = c.authType === "oauth" && c.status !== "connected";
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Monogram name={c.name} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <h3 className="truncate text-[15px] font-semibold">{c.name}</h3>
            <HealthTag health={healthOf(c)} label={c.status === "pending" ? "Pending" : undefined} />
          </div>
          <p className="truncate text-[12.5px] text-subtle">{c.url}</p>
          <p className="text-[12.5px] text-subtle">
            {c.authType === "none" ? "No sign-in" : c.authType === "bearer" ? "Bearer token" : "OAuth"}, <span className="t-data">{c.toolCount}</span>{" "}
            {c.toolCount === 1 ? "tool" : "tools"}
          </p>
          {c.status === "error" && c.statusMessage ? <p className="mt-1 text-[12.5px] text-warning">{c.statusMessage}</p> : null}
        </div>
        <label className="flex items-center gap-2 text-[13px] text-muted">
          Use for generation
          <Switch checked={c.useForGeneration} onCheckedChange={(on) => actions.toggle.mutate({ id: c.id, on })} aria-label={`Use ${c.name} for generation`} />
        </label>
        <div className="flex items-center gap-1">
          {reauth ? (
            <Button size="sm" variant="primary" onClick={() => window.location.assign(api.mcpAuthorizeUrl(c.id))}>
              Authorize
            </Button>
          ) : null}
          <Button size="icon-sm" variant="ghost" aria-label={`Sync ${c.name}`} onClick={() => actions.sync.mutate(c.id, { onSuccess: () => void qc.invalidateQueries({ queryKey: qk.models({}) }) })} disabled={actions.sync.isPending && actions.sync.variables === c.id}>
            <RefreshCw className={actions.sync.isPending && actions.sync.variables === c.id ? "animate-spin" : ""} />
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={`Delete ${c.name}`} onClick={() => actions.remove.mutate(c.id)}>
            <Trash2 />
          </Button>
        </div>
      </div>
      {c.tools.length ? (
        <div className="mt-3 border-t border-border pt-3">
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronDown className={`size-4 transition-transform ${open ? "" : "-rotate-90"}`} aria-hidden />
            {open ? "Hide tools" : `Show ${c.tools.length} tools`}
          </button>
          {open ? (
            <ul className="mt-2 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
              {c.tools.map((t) => (
                <li key={t.name} className="min-w-0">
                  <p className="t-data truncate text-[13px] font-semibold">{t.name}</p>
                  {t.description ? <p className="line-clamp-1 text-xs text-subtle">{t.description}</p> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function AddServerDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [authType, setAuthType] = React.useState<"none" | "bearer" | "oauth">("none");
  const [token, setToken] = React.useState("");
  const validUrl = /^https?:\/\/[^\s/]+\.[^\s]+|^https?:\/\/localhost/i.test(url.trim());
  const create = useMutation({
    mutationFn: () => api.createMcpConnection({ name: name.trim(), url: url.trim(), authType, ...(authType === "bearer" ? { bearerToken: token.trim() } : {}) }),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: qk.mcp });
      if (authType === "oauth") window.location.assign(api.mcpAuthorizeUrl(c.id));
      else {
        toast.success("Server added");
        onClose();
      }
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Couldn't add the server. Check the URL."),
  });
  const invalid = !name.trim() ? "Give it a name." : !validUrl ? "Enter the server URL, starting with https://." : authType === "bearer" && !token.trim() ? "Paste the bearer token." : null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Add MCP server</DialogTitle>
          <DialogDescription>Streamable HTTP servers only. Tokens are stored encrypted.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Name" htmlFor="mcp-name">
            <Input id="mcp-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="My video tools" autoFocus />
          </Field>
          <Field label="Server URL" htmlFor="mcp-url">
            <Input id="mcp-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/mcp" inputMode="url" />
          </Field>
          <Field label="Authentication">
            <Seg aria-label="Authentication" value={authType} onChange={setAuthType} options={[{ value: "none", label: "None" }, { value: "bearer", label: "Bearer token" }, { value: "oauth", label: "OAuth" }]} />
          </Field>
          {authType === "bearer" ? (
            <Field label="Bearer token" htmlFor="mcp-token">
              <Input id="mcp-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
            </Field>
          ) : null}
          {authType === "oauth" ? <p className="text-[13px] text-muted">You&apos;ll be sent to the server to sign in, then returned here.</p> : null}
        </div>
        <DialogFooter className="items-center">
          {invalid ? <span className="mr-auto text-xs text-muted">{invalid}</span> : null}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!!invalid || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? "Adding" : authType === "oauth" ? "Add and sign in" : "Add server"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
