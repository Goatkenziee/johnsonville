import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";
import { getSessionUser } from "@/server/auth/session";
import { MarketingHeader } from "@/components/marketing/header";
import { CreditsCalculator, type CalcRate, type CalcRates } from "@/components/marketing/credits-calculator";
import { Faq, SectionTitle } from "@/components/marketing/sections";
import { estimateCredits, getModel, listModels, type ModelDef } from "@/lib/models";
import { PACKS, PLANS, formatPrice } from "@/lib/plans";
import { cn, formatCredits } from "@/lib/utils";

export const metadata: Metadata = { title: "Pricing", description: "Plans, credit packs and what your credits make on each model." };

const PRICING_FAQ = [
  { q: "What happens when I run out of credits?", a: "Generations that need credits stop before they start, and running productions pause at the next shot. Nothing is lost. Top up with a pack or wait for your monthly allowance." },
  { q: "Do plan credits roll over?", a: "On Creator and above, unused plan credits roll over for one month. Credits from packs never expire." },
  { q: "Do failed generations cost anything?", a: "No. Takes that fail the automatic check and jobs you cancel are refunded in full." },
  { q: "Is planning with the Director free?", a: "Yes. Treatments, scripts, cast and storyboards are free to write and edit. Credits are used only when shots, voices and music are generated, after you approve the budget." },
  { q: "Can I cancel any time?", a: "Yes. You keep your plan until the end of the period you paid for, and your pack credits stay on your account." },
  { q: "What does bringing my own keys change?", a: "Generations that run on your own provider keys are billed by that provider directly and cost no credits here." },
];

const INCLUDED = [
  "Every image, video and audio model",
  "Director planning is free",
  "Takes that fail the check are never billed",
  "Your own provider keys at no charge",
  "Characters you can reuse with @mentions",
  "Download what you make",
];

function rate(m: ModelDef | undefined, unitParams: Parameters<typeof estimateCredits>[2], divide = 1): CalcRate | null {
  if (!m) return null;
  const kind = m.kinds.includes("text-to-video") ? "text-to-video" : m.kinds.includes("text-to-image") ? "text-to-image" : m.kinds[0];
  return { id: m.id, name: m.name, vendor: m.vendor, per: Math.max(0.01, estimateCredits(m, kind, unitParams) / divide) };
}

function calculatorRates(): CalcRates {
  const all = listModels();
  const video = ["kling-4", "veo-3.1", "seedance-2.5", "runway-gen-4.5", "wan-3.0", "kling-4-flash"]
    .map((id) => {
      const m = all.find((x) => x.id === id);
      const res = m?.capabilities.resolutions?.includes("1080p") ? "1080p" : undefined;
      return rate(m, { durationSec: 10, resolution: res }, 10);
    })
    .filter((r): r is CalcRate => !!r);
  const image = ["nano-banana-pro", "gpt-image-2", "seedream-5.5", "flux-3"].map((id) => rate(getModel(id), { numOutputs: 1 })).filter((r): r is CalcRate => !!r);
  const tts = getModel("elevenlabs-tts");
  const music = getModel("elevenlabs-music");
  return {
    video,
    image,
    voice: tts ? { id: tts.id, name: tts.name, vendor: tts.vendor, per: tts.pricing.credits } : null,
    music: music ? { id: music.id, name: music.name, vendor: music.vendor, per: music.pricing.credits } : null,
  };
}

/** Percent saved per credit against the smallest pack. */
function saving(pk: (typeof PACKS)[number]): number {
  const base = PACKS[0].priceUsd / PACKS[0].credits;
  return Math.round((1 - pk.priceUsd / pk.credits / base) * 100);
}

export default async function PricingPage() {
  const user = await getSessionUser().catch(() => null);
  const signedIn = !!user;
  const viaSignup = (target: string) => (signedIn ? target : `/signup?next=${encodeURIComponent(target)}`);
  const rates = calculatorRates();
  return (
    <>
      <MarketingHeader signedIn={signedIn} />
      <main id="main" className="overflow-x-clip">
        <section className="mx-auto max-w-[1440px] px-4 pb-14 pt-20 md:px-8 md:pb-20 md:pt-28">
          <h1 className="t-scope text-[clamp(46px,7.4vw,112px)]">
            <span className="mk-line" style={{ ["--i" as string]: 0 }}>
              <span>Simple credits.</span>
            </span>
            <span className="mk-line" style={{ ["--i" as string]: 1 }}>
              <span>Every model.</span>
            </span>
          </h1>
          <p className="mk-enter mt-7 max-w-[56ch] text-[17px] leading-relaxed text-muted">
            A plan is a monthly credit allowance that works on every model and on the Director. Planning is free, failed takes are free, and your own keys cost nothing.
          </p>
        </section>

        <section aria-label="Plans" className="mx-auto max-w-[1440px] px-4 md:px-8">
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {PLANS.map((p, i) => (
              <li
                key={p.id}
                className={cn("mk-enter relative flex flex-col rounded-[10px] border bg-surface p-6", p.highlighted ? "border-fg/35" : "border-border")}
                style={{ ["--i" as string]: i + 1 }}
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[17px] font-semibold">{p.name}</h2>
                  {p.highlighted ? <span className="rounded-full bg-grade/15 px-2.5 py-0.5 text-[11.5px] font-semibold text-grade">Most popular</span> : null}
                </div>
                <p className="mt-1 text-[13.5px] text-muted">{p.blurb}</p>
                <p className="mt-7 flex items-baseline gap-1.5">
                  <span className="t-scope text-[52px] leading-none">{formatPrice(p.priceMonthlyUsd)}</span>
                  {p.priceMonthlyUsd ? <span className="text-sm text-muted">a month</span> : null}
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
                    <dt className="text-muted">Per 100 credits</dt>
                    <dd className="t-data text-fg">{p.priceMonthlyUsd ? `$${((p.priceMonthlyUsd / p.creditsPerMonth) * 100).toFixed(2)}` : "Free"}</dd>
                  </div>
                </dl>
                <p className="mt-4 text-[13.5px] font-medium text-fg">{p.director}</p>
                <ul className="mt-3 grid flex-1 content-start gap-2">
                  {p.features.map((f) => (
                    <li key={f} className="flex gap-2 text-[13.5px] leading-snug text-muted">
                      <Check className="mt-0.5 size-3.5 flex-none text-subtle" aria-hidden />
                      {f}
                    </li>
                  ))}
                </ul>
                <Link
                  href={p.id === "free" ? (signedIn ? "/app" : "/signup") : viaSignup(`/app/billing?plan=${p.id}`)}
                  className={cn(
                    "mt-8 inline-flex h-11 items-center justify-center rounded-lg text-[14.5px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                    p.highlighted ? "bg-accent text-accent-fg hover:bg-accent-hover" : "border border-border-strong hover:bg-surface-2",
                  )}
                >
                  {p.id === "free" ? (signedIn ? "Open studio" : "Start free") : `Choose ${p.name}`}
                </Link>
              </li>
            ))}
          </ul>
          <ul className="mk-reveal mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[13.5px] text-muted" aria-label="Every plan includes">
            {INCLUDED.map((f) => (
              <li key={f} className="flex items-center gap-2">
                <Check className="size-3.5 text-success" aria-hidden />
                {f}
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="calc-title" className="mx-auto max-w-[1440px] px-4 pt-28 md:px-8 md:pt-36">
          <SectionTitle id="calc-title" title="What your credits make." lede="Move the slider or pick a plan to see how far your credits go on the models people use most." />
          <div className="mk-reveal mt-12">
            <CreditsCalculator rates={rates} />
          </div>
        </section>

        <section aria-labelledby="packs-title" className="mx-auto max-w-[1440px] px-4 pb-8 pt-28 md:px-8 md:pt-36">
          <SectionTitle id="packs-title" title="Top up any time." lede="Credit packs never expire and work alongside any plan. Bigger packs cost less per credit." />
          <ul className="mt-12 grid grid-cols-1 gap-px overflow-hidden rounded-[10px] border border-border bg-border sm:grid-cols-2 lg:grid-cols-5">
            {PACKS.map((pk, i) => (
              <li key={pk.id} className="mk-reveal flex flex-col bg-background p-6" style={{ ["--i" as string]: i }}>
                <p className="t-title text-[28px]">{formatCredits(pk.credits)}</p>
                <p className="text-[13px] text-muted">credits</p>
                <p className="mt-5 flex items-baseline gap-2">
                  <span className="text-[20px] font-semibold">${pk.priceUsd}</span>
                  <span className="t-data text-[13px] text-muted">${((pk.priceUsd / pk.credits) * 100).toFixed(2)} per 100</span>
                </p>
                <p className="mt-1 h-5 text-[12.5px] text-success">{saving(pk) >= 1 ? `${saving(pk)}% less per credit than ${formatCredits(PACKS[0].credits)}` : ""}</p>
                <Link
                  href={viaSignup(`/app/billing?pack=${pk.id}`)}
                  className="mt-5 inline-flex h-9 items-center justify-center rounded-md border border-border-strong text-[13.5px] font-medium transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Buy {formatCredits(pk.credits)}
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <Faq items={PRICING_FAQ} title="Pricing questions" id="pricing-faq" />
      </main>
    </>
  );
}
