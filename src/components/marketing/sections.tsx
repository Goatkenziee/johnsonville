import Link from "next/link";
import { Plus } from "lucide-react";
import { PLANS, formatPrice } from "@/lib/plans";
import { cn, formatCredits } from "@/lib/utils";
import { PromptField } from "./hero";

export function SectionTitle({ title, lede, className, id }: { title: string; lede?: string; className?: string; id?: string }) {
  return (
    <div className={className}>
      <h2 id={id} className="mk-reveal t-scope max-w-[16ch] text-[clamp(36px,4.8vw,72px)]">
        {title}
      </h2>
      {lede ? (
        <p className="mk-reveal mt-5 max-w-[56ch] text-[16px] leading-relaxed text-muted" style={{ ["--i" as string]: 1 }}>
          {lede}
        </p>
      ) : null}
    </div>
  );
}

export function PricingTeaser() {
  return (
    <section aria-labelledby="pricing-teaser" className="border-t border-border">
      <div className="mx-auto max-w-[1440px] px-4 py-24 md:px-8 md:py-36">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <SectionTitle
            id="pricing-teaser"
            title="Pay for what you keep."
            lede="Plans are a monthly credit allowance. Planning with the Director is free, failed takes are free, and generations on your own keys cost nothing."
          />
          <Link
            href="/pricing"
            className="mk-reveal rounded-md border border-border-strong px-4 py-2 text-[14px] font-medium transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            See pricing
          </Link>
        </div>
        <ul className="mt-14 grid grid-cols-1 gap-px overflow-hidden rounded-[10px] border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {PLANS.map((p, i) => (
            <li key={p.id} className="mk-reveal bg-background p-6" style={{ ["--i" as string]: i }}>
              <p className="flex items-center gap-2 text-[14px] font-semibold">
                {p.name}
                {p.highlighted ? <span className="rounded-full bg-grade/15 px-2 py-0.5 text-[11px] font-semibold text-grade">Most popular</span> : null}
              </p>
              <p className="mt-4">
                <span className="t-title text-[40px]">{formatPrice(p.priceMonthlyUsd)}</span>
                {p.priceMonthlyUsd ? <span className="text-sm text-muted"> a month</span> : null}
              </p>
              <p className="mt-1 text-[13.5px] text-muted">
                <span className="t-data text-fg">{formatCredits(p.creditsPerMonth)}</span> credits every month
              </p>
              <p className="mt-5 text-[13.5px] leading-relaxed text-muted">{p.blurb}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export const FAQ_ITEMS: Array<{ q: string; a: string }> = [
  { q: "What does the Director actually do?", a: "It turns one line into a series: it writes a story bible and scripts, designs the cast, boards every scene, picks a model per shot, generates and checks every take, cuts each episode with dialogue, music and captions, and keeps producing new episodes for your channel." },
  { q: "Can I change what it makes?", a: "Yes, at any point. Send a note in plain words, approve or edit the treatment, regenerate one shot, or open the episode on the timeline and change anything by hand." },
  { q: "What is a credit?", a: "One credit is about one US cent of model cost. Every model shows its price before you generate, and the Generate button always states the total." },
  { q: "Do I pay for takes that come out wrong?", a: "No. Every take is checked automatically. Takes that fail the check are redone at our cost, and canceled jobs are refunded in full." },
  { q: "Can I use my own provider keys?", a: "Yes. Connect fal.ai, Higgsfield, Replicate, Google, OpenAI, Runway, Luma, Kling, MiniMax or ElevenLabs in Integrations. Generations on your own keys cost no credits." },
  { q: "Are characters consistent across shots and episodes?", a: "Characters have reference sheets and voices. Mention them with @name in any prompt, in any tool, and the same face and voice come back." },
  { q: "Who owns what I make?", a: "You do, subject to each model provider's terms. Your work is private until you publish it." },
  { q: "Is there an API?", a: "Yes. A REST API and an MCP server use the same models and balance as the studio, so Claude or your own agents can generate and direct for you." },
];

/** Accordion built on <details>: keyboard and screen-reader friendly with no script. */
export function Faq({ items = FAQ_ITEMS, title = "Questions", id = "faq" }: { items?: Array<{ q: string; a: string }>; title?: string; id?: string }) {
  return (
    <section aria-labelledby={id} className="border-t border-border">
      <div className="mx-auto grid max-w-[1440px] gap-10 px-4 py-24 md:px-8 md:py-36 lg:grid-cols-[1fr_1.5fr]">
        <SectionTitle id={id} title={title} />
        <div className="border-t border-border">
          {items.map((f, i) => (
            <details key={f.q} className="mk-reveal group border-b border-border" style={{ ["--i" as string]: Math.min(i, 5) }}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-sm py-5 text-[16px] font-medium transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                {f.q}
                <Plus aria-hidden className="size-4 flex-none text-subtle transition-transform duration-300 group-open:rotate-45" />
              </summary>
              <p className="max-w-[64ch] pb-6 text-[15px] leading-relaxed text-muted">{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function FinalCta({ signedIn }: { signedIn: boolean }) {
  return (
    <section aria-labelledby="final-title" className="relative overflow-hidden border-t border-border">
      <div className="mx-auto flex max-w-[1440px] flex-col items-center px-4 py-28 text-center md:px-8 md:py-44">
        <h2 id="final-title" className="mk-squeeze t-scope text-[clamp(52px,11vw,180px)] leading-[0.88]">
          Make your movie.
        </h2>
        <p className="mk-reveal mt-8 max-w-[48ch] text-[17px] leading-relaxed text-muted">
          Your first episode is one line away. 150 free credits every month, no card needed.
        </p>
        <div className="mk-reveal mt-10 w-full max-w-[680px]" style={{ ["--i" as string]: 1 }}>
          <PromptField signedIn={signedIn} id="final-prompt" size="md" autoType={false} />
        </div>
        <p className={cn("mk-reveal mt-5 text-[13.5px] text-subtle")} style={{ ["--i" as string]: 2 }}>
          {signedIn ? (
            <>
              Or{" "}
              <Link href="/app" className="rounded-sm text-fg underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                open the studio
              </Link>
            </>
          ) : (
            <>
              Already have an account?{" "}
              <Link href="/login" className="rounded-sm text-fg underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Sign in
              </Link>
            </>
          )}
        </p>
      </div>
    </section>
  );
}
