"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { Button, Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui";
import { Brand } from "@/components/shell/brand";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/#director", label: "Director" },
  { href: "/#models", label: "Models" },
  { href: "/explore", label: "Showcase" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Docs" },
];

export function MarketingHeader({ signedIn, overlay }: { signedIn: boolean; overlay?: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  return (
    <header
      className={cn(
        "z-40 w-full",
        overlay ? "absolute inset-x-0 top-0" : "sticky top-0 border-b border-border bg-background/90 backdrop-blur-md",
      )}
    >
      <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-8 px-4 md:px-8">
        <Brand href="/" />
        <nav aria-label="Main" className="hidden items-center gap-6 md:flex">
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
                className="hidden rounded-sm px-2 text-[13.5px] font-medium text-fg hover:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline"
              >
                Sign in
              </Link>
              <Button asChild variant="outline" size="sm">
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
          {signedIn ? null : (
            <Link href="/login" onClick={() => setOpen(false)} className="flex h-11 items-center rounded-md px-3 text-[15px] text-muted hover:bg-surface-2 hover:text-fg">
              Sign in
            </Link>
          )}
        </SheetContent>
      </Sheet>
    </header>
  );
}
