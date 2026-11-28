"use client";
import * as React from "react";
import { Menu, Search } from "lucide-react";
import { Kbd } from "@/components/ui";
import { useLiveInvalidation } from "@/hooks/use-live-events";
import { useMe } from "@/hooks/use-me";
import { Brand } from "./brand";
import { CommandPalette } from "./command-palette";
import { CreditsPill } from "./credits-pill";
import { JobTray } from "./job-tray";
import { MobileSheets, MobileTabBar, type SheetKind } from "./mobile-nav";
import { NotificationsBell } from "./notifications-bell";
import { OfflineNotice } from "./offline-notice";
import { ProjectProvider } from "./project-context";
import { ProjectSwitcher } from "./project-switcher";
import { Sidebar } from "./sidebar";
import { UserMenu } from "./user-menu";
import { useRunningProductions } from "./use-shell-data";
import type { SessionUserLite } from "./types";

const COLLAPSE_KEY = "cp.sidebar.collapsed";
const flagListeners = new Set<() => void>();

function useCollapsed(): [boolean, () => void] {
  const value = React.useSyncExternalStore(
    (cb) => {
      flagListeners.add(cb);
      return () => flagListeners.delete(cb);
    },
    () => {
      try {
        return window.localStorage.getItem(COLLAPSE_KEY) === "1";
      } catch {
        return false;
      }
    },
    () => false,
  );
  const toggle = React.useCallback(() => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, value ? "0" : "1");
    } catch {
      /* storage unavailable: nothing to persist */
    }
    for (const l of flagListeners) l();
  }, [value]);
  return [value, toggle];
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || !!t.closest("[role=dialog],[role=menu],[cmdk-root]");
}

/** The signed-in studio frame: sidebar, top bar, mobile tab bar, command palette, live updates. */
export function AppShell({ user, children }: { user: SessionUserLite; children: React.ReactNode }) {
  useLiveInvalidation();
  const [collapsed, toggleCollapsed] = useCollapsed();
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [newOpen, setNewOpen] = React.useState(false);
  const [sheet, setSheet] = React.useState<SheetKind>(null);
  const { data: me } = useMe();
  const { onAir } = useRunningProductions();

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
      if (e.key === "[") {
        e.preventDefault();
        toggleCollapsed();
      } else if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        setNewOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleCollapsed]);

  const balance = me?.wallet.balance ?? null;
  const plan = me?.wallet.plan ?? "free";

  return (
    <ProjectProvider>
      <a
        href="#main"
        className="sr-only z-[70] rounded-md bg-elevated px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>
      <div className="flex h-dvh overflow-hidden bg-background">
        <Sidebar
          user={user}
          balance={balance}
          plan={plan}
          onAirCount={onAir.length}
          collapsed={collapsed}
          onToggle={toggleCollapsed}
          newOpen={newOpen}
          onNewOpenChange={setNewOpen}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 flex-none items-center gap-2 border-b border-border bg-background px-3 md:gap-3 md:px-5">
            <button
              type="button"
              onClick={() => setSheet("all")}
              className="grid size-9 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
              aria-label="Open menu"
            >
              <Menu className="size-5" strokeWidth={1.6} />
            </button>
            <Brand href="/app" hideWord className="md:hidden" />
            <div className="hidden min-w-0 md:block">
              <ProjectSwitcher />
            </div>
            <div className="hidden lg:block">
              <OfflineNotice />
            </div>
            <div className="lg:hidden">
              <OfflineNotice compact />
            </div>

            <div className="ml-auto flex items-center gap-1.5 md:gap-2">
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="hidden h-[34px] w-[min(26vw,280px)] items-center gap-2 rounded-md border border-border bg-surface px-3 text-[13px] text-subtle hover:border-border-strong hover:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:flex"
                aria-label="Search tools, models and productions"
                aria-keyshortcuts="Meta+K Control+K"
              >
                <Search className="size-4" />
                <span className="flex-1 text-left">Search</span>
                <Kbd>⌘K</Kbd>
              </button>
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="grid size-9 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
                aria-label="Search"
              >
                <Search className="size-[18px]" strokeWidth={1.6} />
              </button>
              <div className="hidden sm:block">
                <JobTray />
              </div>
              <div className="sm:hidden">
                <JobTray compact />
              </div>
              <div className="hidden sm:block">
                <CreditsPill />
              </div>
              <NotificationsBell />
              <div className="hidden md:block">
                <UserMenu user={user} />
              </div>
            </div>
          </header>
          <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto pb-[calc(60px+env(safe-area-inset-bottom))] outline-none md:pb-0">
            {children}
          </main>
        </div>
      </div>
      <MobileTabBar sheet={sheet} onSheet={setSheet} />
      <MobileSheets sheet={sheet} onSheet={setSheet} user={user} balance={balance} plan={plan} onAirCount={onAir.length} />
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} isAdmin={user.role === "admin"} />
    </ProjectProvider>
  );
}

