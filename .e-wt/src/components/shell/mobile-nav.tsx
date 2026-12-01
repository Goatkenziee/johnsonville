"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Clapperboard, House, Library, Shapes, UserRound } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui";
import { cn } from "@/lib/utils";
import { getPlan } from "@/lib/plans";
import { ACCOUNT_ITEMS, NAV_GROUPS, STUDIO_ITEMS, isActive } from "./nav";
import { CreditsMeter } from "./credits-meter";
import { signOutAndLeave } from "./user-menu";
import type { SessionUserLite } from "./types";

type SheetKind = "studio" | "you" | "all" | null;

const tabCls =
  "flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium text-muted aria-[current=page]:text-fg data-[open=true]:text-fg";

/** 5-item bottom tab bar: Home, Studio, Director, Library, You. */
export function MobileTabBar({ sheet, onSheet }: { sheet: SheetKind; onSheet: (s: SheetKind) => void }) {
  const pathname = usePathname() ?? "/app";
  const studioActive = STUDIO_ITEMS.some((i) => isActive(pathname, i.href));
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 flex h-[60px] border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      <Link href="/app" className={tabCls} aria-current={pathname === "/app" ? "page" : undefined}>
        <House className="size-5" strokeWidth={1.6} /> Home
      </Link>
      <button type="button" className={tabCls} data-open={sheet === "studio" || studioActive} onClick={() => onSheet("studio")} aria-haspopup="dialog">
        <Shapes className="size-5" strokeWidth={1.6} /> Studio
      </button>
      <Link href="/app/director" className={tabCls} aria-current={isActive(pathname, "/app/director") ? "page" : undefined}>
        <Clapperboard className="size-5" strokeWidth={1.6} /> Director
      </Link>
      <Link href="/app/library" className={tabCls} aria-current={isActive(pathname, "/app/library") ? "page" : undefined}>
        <Library className="size-5" strokeWidth={1.6} /> Library
      </Link>
      <button type="button" className={tabCls} data-open={sheet === "you"} onClick={() => onSheet("you")} aria-haspopup="dialog">
        <UserRound className="size-5" strokeWidth={1.6} /> You
      </button>
    </nav>
  );
}

export function MobileSheets({
  sheet,
  onSheet,
  user,
  balance,
  plan,
  onAirCount,
}: {
  sheet: SheetKind;
  onSheet: (s: SheetKind) => void;
  user: SessionUserLite;
  balance: number | null;
  plan: string;
  onAirCount: number;
}) {
  const pathname = usePathname() ?? "/app";
  const close = () => onSheet(null);
  const linkCls = (href: string) =>
    cn(
      "flex h-11 items-center gap-3 rounded-md px-3 text-[14.5px] text-muted hover:bg-surface-2 hover:text-fg",
      isActive(pathname, href) && "bg-surface text-fg",
    );

  return (
    <>
      <Sheet open={sheet === "studio"} onOpenChange={(o) => onSheet(o ? "studio" : null)}>
        <SheetContent side="bottom" className="pb-[calc(env(safe-area-inset-bottom)+20px)]">
          <SheetTitle className="text-lg">Studio</SheetTitle>
          <SheetDescription className="sr-only">Pick a tool</SheetDescription>
          <ul className="grid grid-cols-2 gap-1">
            {STUDIO_ITEMS.map((it) => {
              const Icon = it.icon;
              return (
                <li key={it.href}>
                  <Link href={it.href} onClick={close} className={linkCls(it.href)}>
                    <Icon className="size-[18px] flex-none" strokeWidth={1.6} />
                    <span className="truncate">{it.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <Link href="/explore" onClick={close} className={linkCls("/explore")}>
            See what others made in the Showcase
          </Link>
        </SheetContent>
      </Sheet>

      <Sheet open={sheet === "you"} onOpenChange={(o) => onSheet(o ? "you" : null)}>
        <SheetContent side="bottom" className="pb-[calc(env(safe-area-inset-bottom)+20px)]">
          <SheetTitle className="text-lg">{user.name}</SheetTitle>
          <SheetDescription>
            {user.email}, {getPlan(plan).name} plan
          </SheetDescription>
          {balance !== null ? <CreditsMeter balance={balance} plan={plan} /> : null}
          <ul className="grid gap-0.5">
            {[
              { href: "/app/settings", label: "Settings" },
              { href: "/app/billing", label: "Billing" },
              { href: "/app/developers", label: "Developers" },
              { href: "/app/notifications", label: "Notifications" },
              { href: "/docs", label: "Docs" },
              ...(user.role === "admin" ? [{ href: "/admin", label: "Admin" }] : []),
            ].map((it) => (
              <li key={it.href}>
                <Link href={it.href} onClick={close} className={linkCls(it.href)}>
                  {it.label}
                </Link>
              </li>
            ))}
            <li>
              <button type="button" onClick={() => void signOutAndLeave()} className="flex h-11 w-full items-center rounded-md px-3 text-left text-[14.5px] text-muted hover:bg-surface-2 hover:text-fg">
                Sign out
              </button>
            </li>
          </ul>
        </SheetContent>
      </Sheet>

      <Sheet open={sheet === "all"} onOpenChange={(o) => onSheet(o ? "all" : null)}>
        <SheetContent side="left" className="gap-5">
          <SheetTitle className="text-lg">Menu</SheetTitle>
          <SheetDescription className="sr-only">Every page in the studio</SheetDescription>
          {NAV_GROUPS.map((g, i) => (
            <div key={i}>
              {g.label ? <p className="px-3 pb-1 text-xs font-semibold text-subtle">{g.label}</p> : null}
              <ul className="grid gap-0.5">
                {g.items.map((it) => {
                  const Icon = it.icon;
                  return (
                    <li key={it.href}>
                      <Link href={it.href} onClick={close} className={linkCls(it.href)} aria-current={isActive(pathname, it.href) ? "page" : undefined}>
                        <Icon className="size-[18px] flex-none" strokeWidth={1.6} />
                        <span className="truncate">{it.label}</span>
                        {it.href === "/app/channels" && onAirCount > 0 ? (
                          <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-subtle">
                            <span className="tally-dot is-live" aria-hidden />
                            <span className="t-data">{onAirCount}</span> on air
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <div>
            <p className="px-3 pb-1 text-xs font-semibold text-subtle">Account</p>
            <ul className="grid gap-0.5">
              {ACCOUNT_ITEMS.filter((a) => !a.href.includes("?tab=") || a.href.endsWith("profile")).map((it) => (
                <li key={it.href}>
                  <Link href={it.href} onClick={close} className={linkCls(it.href)}>
                    {it.label.replace("Settings: profile", "Settings")}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

export type { SheetKind };
