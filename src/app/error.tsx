"use client";
import * as React from "react";
import Link from "next/link";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
  React.useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main id="main" className="flex min-h-[70dvh] flex-col justify-center px-4 py-16 md:px-8">
      <h1 className="t-title text-[28px]">Something broke on this page</h1>
      <p className="mt-3 max-w-[56ch] text-[15px] leading-relaxed text-muted">
        Your work is safe: generations and productions keep running on the server. Try again, and if it keeps happening, send us the reference below.
      </p>
      {digest ? <p className="t-data mt-3 text-[13px] text-subtle">Reference {digest}</p> : null}
      <div className="mt-7 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => retry()}
          className="inline-flex h-10 items-center rounded-lg bg-fg px-4 text-sm font-semibold text-background hover:bg-fg/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          Try again
        </button>
        <Link href="/app" className="inline-flex h-10 items-center rounded-lg border border-border-strong px-4 text-sm font-medium hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Go to Home
        </Link>
      </div>
    </main>
  );
}
