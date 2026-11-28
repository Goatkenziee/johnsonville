import Link from "next/link";
import { Brand } from "@/components/shell/brand";
import { BRAND } from "@/lib/brand";

const COLS = [
  {
    title: "Product",
    links: [
      { href: "/#director", label: "Director" },
      { href: "/#models", label: "Models" },
      { href: "/explore", label: "Showcase" },
      { href: "/pricing", label: "Pricing" },
    ],
  },
  {
    title: "Studio",
    links: [
      { href: "/app/video", label: "Video" },
      { href: "/app/image", label: "Image" },
      { href: "/app/voices", label: "Lip sync and voices" },
      { href: "/app/characters", label: "Characters" },
    ],
  },
  {
    title: "Developers",
    links: [
      { href: "/docs", label: "Docs" },
      { href: "/app/developers", label: "API keys" },
      { href: "/api/v1/openapi", label: "OpenAPI spec" },
    ],
  },
];

export function MarketingFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto grid max-w-[1440px] gap-10 px-4 py-14 md:grid-cols-[1.4fr_repeat(3,1fr)] md:px-8">
        <div>
          <Brand />
          <p className="mt-3 max-w-[34ch] text-[13px] leading-relaxed text-muted">{BRAND.tagline}. Every image, video and audio model in one studio, with a Director that finishes the film.</p>
        </div>
        {COLS.map((c) => (
          <div key={c.title}>
            <h2 className="text-[12.5px] font-semibold text-subtle">{c.title}</h2>
            <ul className="mt-3 grid gap-2">
              {c.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="rounded-sm text-[13.5px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-5 text-xs text-subtle md:px-8">
        <span>
          &copy; {new Date().getFullYear()} {BRAND.name}
        </span>
        <span>Generations that fail our check are never billed.</span>
      </div>
    </footer>
  );
}
