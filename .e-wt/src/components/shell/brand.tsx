import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

/** The mark: two frames side by side, the cut between them. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg className={cn("h-[14px] w-[19px] flex-none", className)} viewBox="0 0 19 14" aria-hidden>
      <rect width="8" height="14" rx="1.5" fill="currentColor" />
      <rect x="11" width="8" height="14" rx="1.5" fill="currentColor" opacity="0.42" />
    </svg>
  );
}

export function Brand({ href = "/", hideWord, className }: { href?: string; hideWord?: boolean; className?: string }) {
  return (
    <Link
      href={href}
      aria-label={`${BRAND.name} home`}
      className={cn("inline-flex items-center gap-2.5 rounded-md text-fg no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
    >
      <BrandMark />
      {hideWord ? null : (
        <span className="text-[18px] font-[780] tracking-[-0.03em]" style={{ fontStretch: "118%" }}>
          {BRAND.name}
        </span>
      )}
    </Link>
  );
}
