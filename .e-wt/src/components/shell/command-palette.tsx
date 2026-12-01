"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import { useQuery } from "@tanstack/react-query";
import { Clapperboard, CornerDownLeft, CreditCard, Film, Image as ImageIcon, LogOut, Search, Settings, Sparkles, Video, AudioLines } from "lucide-react";
import { api, qk } from "@/lib/api/client";
import type { ModelSummaryDTO } from "@/lib/api/types";
import { ACCOUNT_ITEMS, ALL_NAV_ITEMS } from "./nav";
import { useProductionsSafe } from "./use-shell-data";
import { signOutAndLeave } from "./user-menu";

function toolForModel(m: ModelSummaryDTO): string {
  const k = m.kinds;
  if (m.modality === "audio" || k.includes("lipsync") || k.includes("talking-avatar")) return `/app/voices?model=${encodeURIComponent(m.id)}`;
  if (k.some((x) => x.startsWith("upscale") || x === "remove-background" || x === "relight" || x.startsWith("face-swap") || x === "virtual-try-on")) {
    if (!k.includes("text-to-image") && !k.includes("text-to-video") && !k.includes("image-to-video")) return `/app/enhance?model=${encodeURIComponent(m.id)}`;
  }
  if (m.modality === "image") return `/app/image?model=${encodeURIComponent(m.id)}`;
  return `/app/video?model=${encodeURIComponent(m.id)}`;
}

const itemCls =
  "flex h-10 cursor-pointer select-none items-center gap-3 rounded-md px-3 text-[13.5px] text-muted outline-none data-[selected=true]:bg-elevated-2 data-[selected=true]:text-fg [&_svg]:size-4 [&_svg]:flex-none";
const groupCls =
  "px-2 pb-1 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-subtle";

export function CommandPalette({ open, onOpenChange, isAdmin }: { open: boolean; onOpenChange: (o: boolean) => void; isAdmin: boolean }) {
  const router = useRouter();
  const [search, setSearch] = React.useState("");
  const models = useQuery({ queryKey: qk.models(), queryFn: () => api.models(), enabled: open, staleTime: 5 * 60_000 });
  const productions = useProductionsSafe();

  const go = (href: string) => {
    onOpenChange(false);
    setSearch("");
    router.push(href);
  };

  return (
    <Command.Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setSearch("");
      }}
      label="Search tools, models, productions and settings"
      overlayClassName="fixed inset-0 z-50 bg-black/70"
      contentClassName="fixed left-1/2 top-[12vh] z-50 w-[min(94vw,620px)] -translate-x-1/2 overflow-hidden rounded-2xl border border-border-strong bg-elevated text-fg shadow-panel"
    >
      <div className="flex items-center gap-3 border-b border-border px-4">
        <Search className="size-4 flex-none text-subtle" aria-hidden />
        <Command.Input
          value={search}
          onValueChange={setSearch}
          placeholder="Jump to a tool, model, film or setting"
          className="h-13 w-full bg-transparent text-[15px] text-fg outline-none placeholder:text-subtle"
        />
      </div>
      <Command.List className="max-h-[min(60vh,480px)] overflow-y-auto pb-2">
        <Command.Empty className="px-5 py-8 text-sm text-muted">Nothing matches &ldquo;{search}&rdquo;. Try a tool name like Video or a model like Kling.</Command.Empty>

        <Command.Group heading="Actions" className={groupCls}>
          <Command.Item className={itemCls} onSelect={() => go("/app/director/new")} keywords={["film", "director", "start", "create"]}>
            <Clapperboard /> New production
          </Command.Item>
          <Command.Item className={itemCls} onSelect={() => go("/app/video")} keywords={["shoot", "create", "clip"]}>
            <Video /> Generate a video
          </Command.Item>
          <Command.Item className={itemCls} onSelect={() => go("/app/image")} keywords={["create", "still"]}>
            <ImageIcon /> Generate an image
          </Command.Item>
          <Command.Item className={itemCls} onSelect={() => go("/app/billing")} keywords={["credits", "buy", "pack"]}>
            <CreditCard /> Top up credits
          </Command.Item>
        </Command.Group>

        <Command.Group heading="Go to" className={groupCls}>
          {ALL_NAV_ITEMS.map((it) => {
            const Icon = it.icon;
            return (
              <Command.Item key={it.href} value={`go ${it.label}`} className={itemCls} onSelect={() => go(it.href)} keywords={it.keywords}>
                <Icon /> {it.label}
                {it.hint ? <span className="ml-auto truncate text-xs text-subtle">{it.hint}</span> : null}
              </Command.Item>
            );
          })}
          {ACCOUNT_ITEMS.map((it) => (
            <Command.Item key={it.href} value={`go ${it.label}`} className={itemCls} onSelect={() => go(it.href)} keywords={it.keywords}>
              <Settings /> {it.label}
            </Command.Item>
          ))}
          {isAdmin ? (
            <Command.Item value="go admin" className={itemCls} onSelect={() => go("/admin")} keywords={["jobs", "users"]}>
              <Settings /> Admin
            </Command.Item>
          ) : null}
        </Command.Group>

        {(productions.data ?? []).length ? (
          <Command.Group heading="Productions" className={groupCls}>
            {(productions.data ?? []).slice(0, 20).map((p) => (
              <Command.Item key={p.id} value={`production ${p.title} ${p.id}`} className={itemCls} onSelect={() => go(`/app/director/${p.id}`)}>
                <Film /> <span className="truncate">{p.title}</span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        {search.trim().length > 0 ? (
          <Command.Group heading="Models" className={groupCls}>
            {models.isLoading ? <div className="px-3 py-2 text-xs text-subtle">Loading models&hellip;</div> : null}
            {models.isError ? <div className="px-3 py-2 text-xs text-subtle">Models couldn&rsquo;t load. Try again in a moment.</div> : null}
            {(models.data ?? []).map((m) => (
              <Command.Item
                key={m.id}
                value={`model ${m.name} ${m.vendor} ${m.id}`}
                keywords={[m.family, m.modality, ...m.tags]}
                className={itemCls}
                onSelect={() => go(toolForModel(m))}
              >
                {m.modality === "image" ? <ImageIcon /> : m.modality === "audio" ? <AudioLines /> : m.modality === "video" ? <Video /> : <Sparkles />}
                <span className="truncate">{m.name}</span>
                <span className="ml-auto text-xs text-subtle">{m.vendor}</span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        <Command.Group heading="Account" className={groupCls}>
          <Command.Item className={itemCls} onSelect={() => void signOutAndLeave()} keywords={["log out", "logout"]}>
            <LogOut /> Sign out
          </Command.Item>
        </Command.Group>
      </Command.List>
      <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-xs text-subtle">
        <span className="inline-flex items-center gap-1.5">
          <CornerDownLeft className="size-3" /> to open
        </span>
        <span>Esc to close</span>
      </div>
    </Command.Dialog>
  );
}
