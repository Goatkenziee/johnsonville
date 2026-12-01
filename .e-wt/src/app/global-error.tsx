"use client";
import "./globals.css";

/** Last-resort boundary: replaces the root layout, so it renders its own html and body. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
  return (
    <html lang="en" className="bg-background">
      <body className="min-h-dvh bg-background font-sans text-fg antialiased">
        <main className="flex min-h-dvh flex-col justify-center px-6 py-16 md:px-10">
          <h1 className="t-title text-[28px]">The studio couldn&rsquo;t load</h1>
          <p className="mt-3 max-w-[56ch] text-[15px] leading-relaxed text-muted">
            Something failed before the page could start. Your generations and productions are safe on the server. Reload to try again.
          </p>
          {digest ? <p className="t-data mt-3 text-[13px] text-subtle">Reference {digest}</p> : null}
          <div className="mt-7 flex gap-3">
            <button type="button" onClick={() => retry()} className="inline-flex h-10 items-center rounded-lg bg-fg px-4 text-sm font-semibold text-background">
              Try again
            </button>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" className="inline-flex h-10 items-center rounded-lg border border-border-strong px-4 text-sm font-medium">
              Go to the homepage
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
