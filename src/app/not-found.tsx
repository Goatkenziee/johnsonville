import Link from "next/link";
import { Brand } from "@/components/shell/brand";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex h-16 items-center px-4 md:px-8">
        <Brand />
      </header>
      <main id="main" className="flex flex-1 flex-col justify-center px-4 pb-24 md:px-8">
        <p className="t-data text-[15px] text-subtle">404</p>
        <h1 className="t-scope mt-3 max-w-[14ch] text-[clamp(40px,7vw,88px)]">This page isn&rsquo;t here.</h1>
        <p className="mt-5 max-w-[52ch] text-[16px] leading-relaxed text-muted">
          The link may be old, or the production was made private. Check the address, or head back to the studio.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/app" className="inline-flex h-10 items-center rounded-lg bg-fg px-4 text-sm font-semibold text-background hover:bg-fg/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
            Open studio
          </Link>
          <Link href="/explore" className="inline-flex h-10 items-center rounded-lg border border-border-strong px-4 text-sm font-medium hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Browse the showcase
          </Link>
        </div>
      </main>
    </div>
  );
}
