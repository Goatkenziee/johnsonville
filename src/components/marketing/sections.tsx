import Link from "next/link";
import { Check } from "lucide-react";
import { PrintFrame } from "@/components/media/print-frame";
import { Button } from "@/components/ui";
import type { GenerationDTO } from "@/lib/api/types";
import { estimateCredits, listModels, type ModelDef } from "@/lib/models";
import { PLANS, formatPrice } from "@/lib/plans";
import { cn, formatCredits } from "@/lib/utils";

function stillFor(g: GenerationDTO | undefined): string | null {
  const a = g?.outputs.find((o) => o.kind === "image" || o.kind === "video");
  if (!a) return null;
  return a.kind === "image" ? a.thumbnailUrl ?? a.url : a.posterUrl ?? a.thumbnailUrl ?? null;
}

export function SectionTitle({ title, lede, className }: { title: string; lede?: string; className?: string }) {
  return (
    <div className={cn("max-w-[680px]", className)}>
      <h2 className="text-[clamp(30px,4.2vw,48px)] font-[780] leading-[1.02] tracking-[-0.03em]" style={{ fontStretch: "112%" }}>
        {title}
      </h2>
      {lede ? <p className="mt-4 max-w-[58ch] text-[16px] leading-relaxed text-muted">{lede}</p> : null}
    </div>
  );
}

const STEPS = [
  { t: "0:00", title: "You write one line", body: "A premise, a format and a length. Pick one film, a series, or a channel that keeps going." },
  { t: "0:40", title: "Treatment, cast and budget", body: "The Director writes the story bible and a shot list, casts each character, and prices the episode. You approve it or change it." },
  { t: "3:10", title: "Every shot, checked", body: "Each shot goes to the model that suits it. A reviewer checks faces, hands and continuity; failures are regenerated and never billed." },
  { t: "11:30", title: "An edited episode", body: "Dialogue, score, effects and captions on a real timeline you can open and change. Then the next episode starts." },
];

export function DirectorSection() {
  return (
    <section id="director" className="scroll-mt-20 border-t border-border">
      <div className="mx-auto grid max-w-[1440px] gap-12 px-4 py-20 md:px-8 md:py-28 lg:grid-cols-[1fr_minmax(0,560px)] lg:gap-20">
        <div>
          <SectionTitle
            title="From one line to a finished episode"
            lede="The Director runs the whole production and stops where you want a say. Step in at any shot, or let it run."
          />
          <ol className="mt-10 grid gap-0 border-t border-border">
            {STEPS.map((s) => (
              <li key={s.t} className="grid grid-cols-[64px_1fr] gap-4 border-b border-border py-5">
                <span className="t-data pt-0.5 text-[14px] text-subtle">{s.t}</span>
                <div>
                  <h3 className="text-[15px] font-semibold">{s.title}</h3>
                  <p className="mt-1 max-w-[56ch] text-[14px] leading-relaxed text-muted">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <figure className="self-start overflow-hidden rounded-2xl border border-border bg-surface" aria-label="The Director chat, as it appears in the studio">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="text-[13px] font-semibold">The Ardent Crossing</span>
            <span className="inline-flex items-center gap-1.5 text-xs text-muted">
              <span className="tally-dot is-live" aria-hidden /> Episode 2 generating
            </span>
          </div>
          <div className="t-script grid gap-5 px-5 py-5 text-[13.5px] leading-[1.55]">
            <div>
              <p className="text-center text-[12.5px] tracking-wide text-muted">YOU</p>
              <p className="mx-auto mt-1 max-w-[40ch]">A ferry pilot keeps meeting a passenger who says the boat sank in 1987.</p>
            </div>
            <div>
              <p className="text-center text-[12.5px] tracking-wide text-muted">DIRECTOR</p>
              <p className="mx-auto mt-1 max-w-[40ch]">
                Six episodes, eight minutes each. Ines pilots the night run; Agnes is the passenger. Rain, sodium light, no score until the reveal.
              </p>
            </div>
            <div className="grid gap-1 text-[13px] text-muted">
              <p>Wrote the story bible and 42 shots.</p>
              <p>Cast Ines and Agnes. Sheets locked.</p>
              <p>Shot 6 failed the check: her left hand changes shape at 0:03. Regenerating with Seedance 2.0. Not billed.</p>
            </div>
          </div>
          <div className="border-t border-border bg-background/40 p-4 font-sans">
            <p className="text-[13.5px]">
              Episode 2 will cost about <span className="t-data text-fg">280</span> credits.
            </p>
            <div className="mt-3 flex gap-2" aria-hidden>
              <span className="inline-flex h-8 items-center rounded-md border border-border-strong px-3 text-[13px] font-medium">Approve</span>
              <span className="inline-flex h-8 items-center rounded-md px-3 text-[13px] text-muted">Change the plan</span>
            </div>
          </div>
        </figure>
      </div>
    </section>
  );
}

export function ChecksSection({ items }: { items: GenerationDTO[] }) {
  const stills = items.map(stillFor).filter(Boolean) as string[];
  const s = (i: number) => stills[i % Math.max(1, stills.length)] ?? null;
  const frames = [
    { state: "printed" as const, img: s(0), caption: "Done", note: "Passed the check. Hover to play." },
    { state: "developing" as const, img: s(1), caption: "Generating", note: "64%, about 40 seconds left." },
    { state: "queued" as const, img: null, caption: "Queued", note: "Starts in about a minute." },
    { state: "ng" as const, img: s(2), caption: "Failed the check", note: "Regenerated for free. You only pay for takes you keep." },
  ];
  return (
    <section className="border-t border-border">
      <div className="mx-auto max-w-[1440px] px-4 py-20 md:px-8 md:py-28">
        <SectionTitle
          title="Every take is checked before you pay for it"
          lede="A reviewer model looks at every generation for broken hands, drifting faces and continuity errors. Anything that fails is retried at our cost."
        />
        <ul className="mt-12 grid grid-cols-2 gap-1 lg:grid-cols-4">
          {frames.map((f) => (
            <li key={f.caption}>
              <PrintFrame
                state={f.state}
                progress={0.64}
                imageSrc={f.img}
                aspect="4 / 3"
                className="rounded-[6px]"
                label={f.state === "developing" ? "64%" : f.state === "queued" ? "Queued" : undefined}
              />
              <p className="mt-3 text-[14px] font-semibold">{f.caption}</p>
              <p className="mt-0.5 text-[13px] text-muted">{f.note}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function modelNote(m: ModelDef): string {
  const bits: string[] = [];
  if (m.capabilities.maxDurationSec) bits.push(`up to ${m.capabilities.maxDurationSec} s`);
  if (m.capabilities.nativeAudio) bits.push("sound");
  if (m.capabilities.resolutions?.includes("4k")) bits.push("4K");
  if (m.capabilities.supportsEndFrame) bits.push("end frame");
  return bits.slice(0, 3).join(", ");
}

function fromCredits(m: ModelDef): string {
  if (m.modality === "video") {
    const kind = m.kinds.find((k) => k === "text-to-video" || k === "image-to-video") ?? m.kinds[0];
    return `${formatCredits(Math.ceil(estimateCredits(m, kind, { durationSec: 5 }) / 5))} / s`;
  }
  if (m.modality === "image") return `${formatCredits(estimateCredits(m, m.kinds[0], { numOutputs: 1 }))} / image`;
  return `${formatCredits(m.pricing.credits)} / ${m.pricing.unit === "1k_chars" ? "1k chars" : m.pricing.unit}`;
}

export function ModelsSection() {
  const all = listModels();
  const groups = [
    { title: "Video", models: all.filter((m) => m.modality === "video" && !m.kinds.every((k) => k.startsWith("upscale"))) },
    { title: "Image", models: all.filter((m) => m.modality === "image" && m.kinds.some((k) => k === "text-to-image" || k === "image-edit")) },
    { title: "Voice, music and sound", models: all.filter((m) => m.modality === "audio") },
  ].map((g) => ({ ...g, models: [...g.models].sort((a, b) => b.quality - a.quality || a.name.localeCompare(b.name)) }));
  return (
    <section id="models" className="scroll-mt-20 border-t border-border">
      <div className="mx-auto max-w-[1440px] px-4 py-20 md:px-8 md:py-28">
        <SectionTitle
          title={`${all.length} models, one balance`}
          lede="Use any of them by hand in the studio, or let the Director choose per shot. Bring your own provider keys and those generations cost no credits."
        />
        <div className="mt-12 grid gap-10 lg:grid-cols-3 lg:gap-8">
          {groups.map((g) => (
            <div key={g.title}>
              <h3 className="border-b border-border pb-3 text-[13px] font-semibold text-subtle">{g.title}</h3>
              <ul>
                {g.models.slice(0, 12).map((m) => (
                  <li key={m.id} className="flex items-baseline justify-between gap-4 border-b border-border py-2.5">
                    <span className="min-w-0">
                      <span className="text-[14px] font-medium">{m.name}</span>
                      <span className="ml-2 text-[12.5px] text-subtle">{m.vendor}</span>
                      {modelNote(m) ? <span className="block truncate text-[12.5px] text-muted">{modelNote(m)}</span> : null}
                    </span>
                    <span className="t-data flex-none text-[13px] text-muted">{fromCredits(m)}</span>
                  </li>
                ))}
              </ul>
              {g.models.length > 12 ? <p className="mt-3 text-[13px] text-subtle">and {g.models.length - 12} more in the studio</p> : null}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function PricingTeaser() {
  return (
    <section className="border-t border-border">
      <div className="mx-auto max-w-[1440px] px-4 py-20 md:px-8 md:py-28">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <SectionTitle title="Pay for what you keep" lede="Plans are a monthly credit allowance. Planning with the Director is free, failed takes are free, and your own keys cost nothing." />
          <Button asChild variant="outline">
            <Link href="/pricing">See pricing</Link>
          </Button>
        </div>
        <ul className="mt-12 grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {PLANS.map((p) => (
            <li key={p.id} className="bg-background p-5">
              <p className="text-[14px] font-semibold">{p.name}</p>
              <p className="mt-3">
                <span className="text-[32px] font-[760] tracking-[-0.02em]" style={{ fontStretch: "112%" }}>
                  {formatPrice(p.priceMonthlyUsd)}
                </span>
                {p.priceMonthlyUsd ? <span className="text-sm text-muted"> a month</span> : null}
              </p>
              <p className="mt-1 text-[13px] text-muted">
                <span className="t-data text-fg">{formatCredits(p.creditsPerMonth)}</span> credits a month
              </p>
              <p className="mt-4 text-[13px] text-muted">{p.blurb}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export const FAQ_ITEMS: Array<{ q: string; a: string }> = [
  { q: "What is a credit?", a: "One credit is about one US cent of model cost. Every model shows its price before you generate, and the Generate button always states the total." },
  { q: "Do I pay for generations that come out wrong?", a: "No. Every take is checked automatically. Takes that fail the check are refunded or regenerated at our cost, and canceled jobs are refunded in full." },
  { q: "Can I use my own provider keys?", a: "Yes. Add keys for fal, Replicate, Google, OpenAI, Runway, Luma, Kling, MiniMax or ElevenLabs in Settings. Generations on your own keys cost no credits." },
  { q: "Who owns what I make?", a: "You do, subject to each model provider's terms. Your work is private unless you publish it to the showcase." },
  { q: "Can I edit what the Director makes?", a: "Every episode is a real timeline. Open it, swap a shot, regenerate one line of dialogue, change the music, and render again." },
  { q: "Is there an API?", a: "Yes. A REST API and an MCP server use the same balance and models as the studio, so agents like Claude can generate and direct for you." },
];

export function Faq({ items = FAQ_ITEMS, title = "Questions" }: { items?: Array<{ q: string; a: string }>; title?: string }) {
  return (
    <section className="border-t border-border">
      <div className="mx-auto grid max-w-[1440px] gap-10 px-4 py-20 md:px-8 md:py-28 lg:grid-cols-[1fr_1.4fr]">
        <SectionTitle title={title} />
        <div className="border-t border-border">
          {items.map((f) => (
            <details key={f.q} className="group border-b border-border">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-sm py-5 text-[15px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                {f.q}
                <span aria-hidden className="text-xl leading-none text-subtle transition-transform group-open:rotate-45">
                  +
                </span>
              </summary>
              <p className="max-w-[62ch] pb-5 text-[14.5px] leading-relaxed text-muted">{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function ClosingCta({ signedIn }: { signedIn: boolean }) {
  return (
    <section className="border-t border-border">
      <div className="mx-auto flex max-w-[1440px] flex-col items-start gap-8 px-4 py-24 md:px-8 md:py-32">
        <h2 className="t-scope max-w-[16ch] text-[clamp(38px,6vw,80px)]">Nothing is playing on your channel yet.</h2>
        <div className="flex flex-wrap items-center gap-4">
          <Link
            href={signedIn ? "/app/director/new" : "/signup"}
            className="inline-flex h-11 items-center gap-2 rounded-lg bg-fg px-5 text-[15px] font-semibold text-background hover:bg-fg/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            {signedIn ? "Start a production" : "Start free"}
          </Link>
          <p className="flex items-center gap-2 text-[13.5px] text-muted">
            <Check className="size-4 text-success" aria-hidden /> 150 free credits every month, no card needed
          </p>
        </div>
      </div>
    </section>
  );
}
