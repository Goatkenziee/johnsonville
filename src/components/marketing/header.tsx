"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { Button, Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui";
import { Brand } from "@/components/shell/brand";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/#how", label: "How it works" },
  { href: "/#models", label: "Models" },
  { href: "/explore", label: "Showcase" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Docs" },
];

/**
 * Site header. `overlay` floats it over a full-bleed hero: transparent at the top, solid once
 * the page scrolls, tucked away while scrolling down and back on the way up.
 */
export function MarketingHeader({ signedIn, overlay }: { signedIn: boolean; overlay?: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  const [solid, setSolid] = React.useState(!overlay);
  const [hidden, setHidden] = React.useState(false);

  React.useEffect(() => {
    if (!overlay) return;
    let last = window.scrollY;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const y = window.scrollY;
        setSolid(y > 24);
        setHidden(y > window.innerHeight * 0.9 && y > last + 2);
        if (Math.abs(y - last) > 2) last = y;
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, [overlay]);

  return (
    <header
      className={cn(
        "z-50 w-full transition-[background-color,border-color,transform] duration-300 ease-[var(--ease-standard)]",
        overlay ? "fixed inset-x-0 top-0 border-b" : "sticky top-0 border-b border-border bg-background/85 backdrop-blur-xl",
        overlay && (solid ? "border-border bg-background/75 backdrop-blur-xl" : "border-transparent bg-transparent"),
        overlay && hidden && !open && "-translate-y-full",
      )}
    >
      <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-8 px-4 md:px-8">
        <Brand href="/" />
        <nav aria-label="Main" className="hidden items-center gap-7 md:flex">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={pathname === l.href ? "page" : undefined}
              className="rounded-sm text-[13.5px] text-muted transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:text-fg"
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {signedIn ? (
            <Button asChild variant="outline" size="sm">
              <Link href="/app">Open studio</Link>
            </Button>
          ) : (
            <>
              <Link
                href="/login"
                className="hidden rounded-sm px-2 text-[13.5px] font-medium text-fg transition-colors hover:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline"
              >
                Sign in
              </Link>
              <Button asChild variant="outline" size="sm" className="bg-background/40">
                <Link href="/signup">Start free</Link>
              </Button>
            </>
          )}
          <button
            type="button"
            className="grid size-9 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
          >
            <Menu className="size-5" strokeWidth={1.6} />
          </button>
        </div>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="gap-1">
          <SheetTitle className="mb-3 text-lg">Menu</SheetTitle>
          <SheetDescription className="sr-only">Site navigation</SheetDescription>
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="flex h-11 items-center rounded-md px-3 text-[15px] text-muted hover:bg-surface-2 hover:text-fg">
              {l.label}
            </Link>
          ))}
          {signedIn ? (
            <Link href="/app" onClick={() => setOpen(false)} className="flex h-11 items-center rounded-md px-3 text-[15px] text-muted hover:bg-surface-2 hover:text-fg">
              Open studio
            </Link>
          ) : (
            <>
              <Link href="/login" onClick={() => setOpen(false)} className="flex h-11 items-center rounded-md px-3 text-[15px] text-muted hover:bg-surface-2 hover:text-fg">
                Sign in
              </Link>
              <Link href="/signup" onClick={() => setOpen(false)} className="flex h-11 items-center rounded-md px-3 text-[15px] text-muted hover:bg-surface-2 hover:text-fg">
                Start free
              </Link>
            </>
          )}
        </SheetContent>
      </Sheet>
    </header>
  );
}
