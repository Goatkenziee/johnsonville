import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";
import { getSessionUser } from "@/server/auth/session";
import { MarketingHeader } from "@/components/marketing/header";
import { CreditsCalculator } from "@/components/marketing/credits-calculator";
import { Faq, SectionTitle } from "@/components/marketing/sections";
import { PACKS, PLANS, formatPrice } from "@/lib/plans";
import { cn, formatCredits } from "@/lib/utils";

export const metadata: Metadata = { title: "Pricing", description: "Plans, credit packs and what your credits make on each model." };

const PRICING_FAQ = [
  { q: "What happens when I run out of credits?", a: "Generations that need credits stop before they start, and running productions pause at the next shot. Nothing is lost. Top up with a pack or wait for your monthly allowance." },
  { q: "Do plan credits roll over?", a: "On Creator and above, unused plan credits roll over for one month. Credits from packs never expire." },
  { q: "Do failed generations cost anything?", a: "No. Takes that fail the automatic check and jobs you cancel are refunded in full." },
  { q: "Can I cancel any time?", a: "Yes. You keep your plan until the end of the period you paid for, and your pack credits stay on your account." },
  { q: "What does bringing my own keys change?", a: "Generations that run on your own provider keys are billed by that provider directly and cost no credits here." },
];

export default async function PricingPage() {
  const user = await getSessionUser().catch(() => null);
  const signedIn = !!user;
  const planHref = (id: string) => (signedIn ? `/app/billing?plan=${id}` : `/signup?next=${encodeURIComponent(`/app/billing?plan=${id}`)}`);
  return (
    <>
      <MarketingHeader signedIn={signedIn} />
      <main id="main">
        <section className="mx-auto max-w-[1440px] px-4 pb-16 pt-16 md:px-8 md:pt-24">
          <h1 className="t-scope max-w-[16ch] text-[clamp(40px,6.4vw,84px)]">Pay for what you keep.</h1>
          <p className="mt-6 max-w-[58ch] text-[16px] leading-relaxed text-muted md:text-[17px]">
            One credit is about one cent of model cost. Plans give you a monthly allowance; packs top it up. Planning with the Director, failed takes and anything on your own keys cost nothing.
          </p>

          <div className="mt-14 grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-border bg-border md:grid-cols-2 xl:grid-cols-4">
            {PLANS.map((p) => (
              <div key={p.id} className="flex flex-col bg-background p-6">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-[16px] font-semibold">{p.name}</h2>
                  {p.highlighted ? <span className="text-[12px] font-medium text-grade">Most chosen</span> : null}
                </div>
                <p className="mt-1 text-[13px] text-muted">{p.blurb}</p>
                <p className="mt-6">
                  <span className="text-[44px] font-[760] leading-none tracking-[-0.025em]" style={{ fontStretch: "112%" }}>
                    {formatPrice(p.priceMonthlyUsd)}
                  </span>
                  {p.priceMonthlyUsd ? <span className="ml-1 text-sm text-muted">a month</span> : null}
                </p>
                <dl className="mt-6 grid gap-2 border-y border-border py-4 text-[13.5px]">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Credits a month</dt>
                    <dd className="t-data text-fg">{formatCredits(p.creditsPerMonth)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Generations at once</dt>
                    <dd className="t-data text-fg">{p.concurrency}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Price per 100 credits</dt>
                    <dd className="t-data text-fg">{p.priceMonthlyUsd ? `$${((p.priceMonthlyUsd / p.creditsPerMonth) * 100).toFixed(2)}` : "Free"}</dd>
                  </div>
                </dl>
                <p className="mt-4 text-[13px] text-fg">{p.director}</p>
                <ul className="mt-3 grid flex-1 content-start gap-2">
                  {p.features.map((f) => (
                    <li key={f} className="flex gap-2 text-[13px] leading-snug text-muted">
                      <Check className="mt-0.5 size-3.5 flex-none text-subtle" aria-hidden />
                      {f}
                    </li>
                  ))}
                </ul>
                <Link
                  href={p.id === "free" ? (signedIn ? "/app" : "/signup") : planHref(p.id)}
                  className={cn(
                    "mt-8 inline-flex h-10 items-center justify-center rounded-lg text-[14px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    p.highlighted ? "bg-fg text-background hover:bg-fg/90" : "border border-border-strong hover:bg-surface-2",
                  )}
                >
                  {p.id === "free" ? (signedIn ? "Open studio" : "Start free") : `Choose ${p.name}`}
                </Link>
              </div>
            ))}
          </div>
        </section>

        <section className="border-t border-border">
          <div className="mx-auto max-w-[1440px] px-4 py-20 md:px-8">
            <SectionTitle title="What your credits make" lede="Drag to any balance and see how far it goes on the models people use most." />
            <div className="mt-10">
              <CreditsCalculator />
            </div>
          </div>
        </section>

        <section className="border-t border-border">
          <div className="mx-auto grid max-w-[1440px] gap-10 px-4 py-20 md:px-8 lg:grid-cols-[1fr_1.4fr]">
            <SectionTitle title="Credit packs" lede="One-time top-ups that never expire. Larger packs cost less per credit." />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[460px] text-left text-[14px]">
                <caption className="sr-only">Credit packs</caption>
                <thead>
                  <tr className="border-b border-border text-[12.5px] text-subtle">
                    <th scope="col" className="py-3 font-semibold">Credits</th>
                    <th scope="col" className="py-3 font-semibold">Price</th>
                    <th scope="col" className="py-3 font-semibold">Per 100 credits</th>
                    <th scope="col" className="py-3 text-right font-semibold">Bonus</th>
                  </tr>
                </thead>
                <tbody>
                  {PACKS.map((k) => (
                    <tr key={k.id} className="border-b border-border">
                      <td className="t-data py-3.5 text-fg">{formatCredits(k.credits)}</td>
                      <td className="t-data py-3.5">${k.priceUsd}</td>
                      <td className="t-data py-3.5 text-muted">${((k.priceUsd / k.credits) * 100).toFixed(2)}</td>
                      <td className="t-data py-3.5 text-right text-muted">{k.bonusPercent ? `${k.bonusPercent}% less` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-4 text-[13px] text-subtle">Prices in US dollars, taxes may apply.</p>
            </div>
          </div>
        </section>

        <Faq items={PRICING_FAQ} title="Billing questions" />
      </main>
    </>
  );
}
