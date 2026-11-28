/**
 * Plans and credit packs (isomorphic). Used by /pricing, the credits meter in the app shell
 * and billing. 1 credit is about $0.01 of provider cost with our margin included, so a
 * plan's price and its credits line up; packs get cheaper per credit as they grow.
 */
import type { CreditPackDTO, PlanDTO } from "@/lib/api/types";

export interface Plan extends PlanDTO {
  /** One line under the plan name. */
  blurb: string;
  /** Concurrent takes developing at once. */
  concurrency: number;
  /** Director limits. */
  director: string;
}

export const PLANS: Plan[] = [
  {
    id: "free",
    name: "Free",
    priceMonthlyUsd: 0,
    creditsPerMonth: 150,
    blurb: "Try every tool and plan a film.",
    concurrency: 1,
    director: "Treatments and budgets, one short film a month",
    features: [
      "150 credits every month",
      "Every image, video and audio model",
      "Director planning is free, shooting uses credits",
      "Bring your own provider keys at no charge",
      "Public showcase posting",
    ],
  },
  {
    id: "creator",
    name: "Creator",
    priceMonthlyUsd: 15,
    creditsPerMonth: 1_500,
    blurb: "For regular shorts and social clips.",
    concurrency: 3,
    director: "Films and series up to 10 episodes",
    features: [
      "1,500 credits every month",
      "3 takes developing at once",
      "Private by default, publish when you choose",
      "Unused plan credits roll over for one month",
      "Download originals without a watermark",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    priceMonthlyUsd: 45,
    creditsPerMonth: 5_000,
    blurb: "For people shooting every day.",
    concurrency: 6,
    director: "Series and one endless channel",
    highlighted: true,
    features: [
      "5,000 credits every month",
      "6 takes developing at once",
      "One endless channel on air",
      "API and MCP access with the same balance",
      "Timeline export with stems and an edit list",
    ],
  },
  {
    id: "studio",
    name: "Studio",
    priceMonthlyUsd: 129,
    creditsPerMonth: 15_000,
    blurb: "For teams and always-on channels.",
    concurrency: 12,
    director: "Up to five channels on air",
    features: [
      "15,000 credits every month",
      "12 takes developing at once",
      "Five channels on air",
      "Priority in the render queue",
      "Shared projects and characters",
    ],
  },
];

export const PACKS: CreditPackDTO[] = [
  { id: "pack-500", name: "Short end", credits: 500, priceUsd: 6 },
  { id: "pack-1500", name: "Half reel", credits: 1_500, priceUsd: 17 },
  { id: "pack-5000", name: "Full reel", credits: 5_000, priceUsd: 52, bonusPercent: 4 },
  { id: "pack-15000", name: "Two reels", credits: 15_000, priceUsd: 148, bonusPercent: 9 },
  { id: "pack-50000", name: "Feature", credits: 50_000, priceUsd: 450, bonusPercent: 17 },
];

export function getPlan(id: string | null | undefined): Plan {
  return PLANS.find((p) => p.id === id) ?? PLANS[0];
}

/** "$15" / "Free". */
export function formatPrice(usd: number): string {
  if (usd === 0) return "Free";
  return `$${usd % 1 === 0 ? usd : usd.toFixed(2)}`;
}
