import Link from "next/link";
import { Brand } from "@/components/shell/brand";
import { BRAND } from "@/lib/brand";

const COLS = [
  {
    title: "Product",
    links: [
      { href: "/#how", label: "How it works" },
      { href: "/#models", label: "Models" },
      { href: "/#styles", label: "Styles" },
      { href: "/explore", label: "Showcase" },
      { href: "/pricing", label: "Pricing" },
    ],
  },
  {
    title: "Studio",
    links: [
      { href: "/app/director/new", label: "Start a film" },
      { href: "/app/video", label: "Video" },
      { href: "/app/image", label: "Image" },
      { href: "/app/moves", label: "Camera moves and effects" },
      { href: "/app/characters", label: "Characters" },
    ],
  },
  {
    title: "Connect",
    links: [
      { href: "/app/integrations", label: "Integrations" },
      { href: "/docs", label: "Docs" },
      { href: "/app/developers", label: "API keys" },
      { href: "/api/v1/openapi", label: "OpenAPI spec" },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/login", label: "Sign in" },
      { href: "/signup", label: "Create an account" },
      { href: "/app/billing", label: "Billing" },
    ],
  },
];

export function MarketingFooter() {
  return (
    <footer className="relative overflow-hidden border-t border-border">
      <div className="mx-auto grid max-w-[1440px] gap-10 px-4 pb-10 pt-16 md:grid-cols-[1.5fr_repeat(4,1fr)] md:px-8">
        <div>
          <Brand />
          <p className="mt-4 max-w-[34ch] text-[13.5px] leading-relaxed text-muted">
            {BRAND.tagline}. Every image, video and audio model in one studio, with a Director that finishes the film.
          </p>
        </div>
        {COLS.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <h2 className="text-[12.5px] font-semibold text-subtle">{c.title}</h2>
            <ul className="mt-3 grid gap-2.5">
              {c.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="rounded-sm text-[13.5px] text-muted transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-5 text-xs text-subtle md:px-8">
        <span>
          &copy; {new Date().getFullYear()} {BRAND.name}
        </span>
        <span>Takes that fail our check are never billed.</span>
      </div>
      <div aria-hidden className="mx-auto max-w-[1440px] overflow-hidden px-4 md:px-8">
        <p className="t-scope -mb-[0.2em] select-none whitespace-nowrap pt-6 text-[clamp(64px,18.5vw,280px)] leading-[0.9] text-fg/[0.06]">{BRAND.name}</p>
      </div>
    </footer>
  );
}
