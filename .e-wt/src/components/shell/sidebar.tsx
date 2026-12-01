"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PanelLeft, Plus } from "lucide-react";
import { Avatar, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Kbd, Tooltip } from "@/components/ui";
import { cn } from "@/lib/utils";
import { getPlan } from "@/lib/plans";
import type { SessionUserLite } from "./types";
import { Brand } from "./brand";
import { CreditsMeter } from "./credits-meter";
import { NAV_GROUPS, isActive } from "./nav";

export const NEW_ITEMS = [
  { href: "/app/director/new", label: "Production with the Director" },
  { href: "/app/video", label: "Video" },
  { href: "/app/image", label: "Image" },
  { href: "/app/characters?new=1", label: "Character" },
  { href: "/app/storyboards", label: "Storyboard" },
];

export function Sidebar({
  user,
  balance,
  plan,
  onAirCount,
  collapsed,
  onToggle,
  newOpen,
  onNewOpenChange,
}: {
  user: SessionUserLite;
  balance: number | null;
  plan: string;
  onAirCount: number;
  collapsed: boolean;
  onToggle: () => void;
  newOpen: boolean;
  onNewOpenChange: (open: boolean) => void;
}) {
  const pathname = usePathname() ?? "/app";

  return (
    <aside
      aria-label="Studio"
      className={cn(
        "hidden h-dvh flex-col overflow-y-auto overflow-x-hidden border-r border-border bg-background py-4 transition-[width] duration-200 ease-[var(--ease-standard)] md:flex",
        collapsed ? "w-16 px-2" : "w-[232px] px-3",
      )}
    >
      <div className={cn("flex items-center", collapsed ? "justify-center" : "justify-between pl-2 pr-0.5 pt-1")}>
        <Brand href="/app" hideWord={collapsed} />
        {collapsed ? null : (
          <Tooltip content={<span className="inline-flex items-center gap-2">Collapse sidebar <Kbd>[</Kbd></span>}>
            <button
              type="button"
              onClick={onToggle}
              className="grid size-7 place-items-center rounded-md text-subtle hover:bg-surface-2 hover:text-fg"
              aria-label="Collapse sidebar"
            >
              <PanelLeft className="size-4" />
            </button>
          </Tooltip>
        )}
      </div>

      <DropdownMenu open={newOpen} onOpenChange={onNewOpenChange}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={cn(
              "mt-[18px] mb-3.5 flex h-8 items-center gap-2 rounded-md border border-border-strong text-[13px] font-medium text-fg hover:border-input-border hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              collapsed ? "mx-auto w-11 justify-center" : "mx-1 px-3",
            )}
            aria-label="New"
          >
            <Plus className="size-4" />
            {collapsed ? null : (
              <>
                <span>New</span>
                <Kbd className="ml-auto">N</Kbd>
              </>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          {NEW_ITEMS.map((it, i) => (
            <span key={it.href}>
              {i === 1 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem asChild>
                <Link href={it.href}>{it.label}</Link>
              </DropdownMenuItem>
            </span>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <nav aria-label="Primary" className="flex flex-col gap-[18px]">
        {NAV_GROUPS.map((g, gi) => (
          <div key={gi}>
            {g.label && !collapsed ? <h2 className="px-2.5 pb-1.5 text-xs font-[560] text-subtle">{g.label}</h2> : null}
            {g.label && collapsed ? <div className="mx-3 mb-2 h-px bg-border" aria-hidden /> : null}
            <ul className="flex flex-col gap-px">
              {g.items.map((it) => {
                const active = isActive(pathname, it.href);
                const Icon = it.icon;
                const showTally = it.href === "/app/channels" && onAirCount > 0;
                const link = (
                  <Link
                    href={it.href}
                    aria-current={active ? "page" : undefined}
                    aria-label={collapsed ? it.label + (showTally ? `, ${onAirCount} on air` : "") : undefined}
                    className={cn(
                      "relative flex h-[34px] items-center gap-[11px] rounded-md text-[13.5px] font-[520] text-muted no-underline transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      collapsed ? "justify-center" : "px-2.5",
                      active && "bg-surface text-fg",
                    )}
                  >
                    {active ? (
                      <span
                        aria-hidden
                        className={cn("absolute top-[9px] h-4 w-1 rounded-r-[2px] bg-grade", collapsed ? "-left-2" : "-left-3")}
                      />
                    ) : null}
                    <Icon className="size-[18px] flex-none" strokeWidth={1.6} aria-hidden />
                    {collapsed ? (
                      showTally ? <span className="tally-dot is-live absolute right-2 top-1.5 !size-1.5" aria-hidden /> : null
                    ) : (
                      <>
                        <span className="truncate">{it.label}</span>
                        {showTally ? (
                          <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-subtle">
                            <span className="tally-dot is-live" aria-hidden />
                            <span className="t-data">{onAirCount}</span> on air
                          </span>
                        ) : null}
                      </>
                    )}
                  </Link>
                );
                return (
                  <li key={it.href}>
                    {collapsed ? (
                      <Tooltip content={it.label} side="right">
                        {link}
                      </Tooltip>
                    ) : (
                      link
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="mt-auto grid gap-3 pt-6">
        {balance !== null ? <CreditsMeter balance={balance} plan={plan} collapsed={collapsed} /> : null}
        <div className={cn("border-t border-border pt-3", collapsed && "flex flex-col items-center gap-2")}>
          <Link
            href="/app/settings?tab=profile"
            className={cn("flex items-center gap-2.5 rounded-md py-2 no-underline hover:bg-surface-2", collapsed ? "justify-center px-1" : "px-1.5")}
            aria-label={collapsed ? `${user.name}, ${getPlan(plan).name} plan. Settings` : undefined}
          >
            <Avatar src={user.image} name={user.name} size={30} />
            {collapsed ? null : (
              <span className="min-w-0">
                <b className="block truncate text-[13px] font-semibold text-fg">{user.name}</b>
                <span className="block text-xs text-subtle">{getPlan(plan).name} plan</span>
              </span>
            )}
          </Link>
          {collapsed ? (
            <Tooltip content={<span className="inline-flex items-center gap-2">Expand sidebar <Kbd>[</Kbd></span>} side="right">
              <button
                type="button"
                onClick={onToggle}
                className="grid size-8 place-items-center rounded-md text-subtle hover:bg-surface-2 hover:text-fg"
                aria-label="Expand sidebar"
              >
                <PanelLeft className="size-4" />
              </button>
            </Tooltip>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
