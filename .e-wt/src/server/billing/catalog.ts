import type { CreditPackDTO, PlanDTO } from "@/lib/api/types";

/**
 * Plans and credit packs. Pricing principles (shown on /pricing and /app/billing):
 *  - 1 credit ≈ $0.01 of provider cost; packs list the exact credits you get.
 *  - Purchased and subscription credits never expire; cancel any time, no lock-in.
 *  - Bring-your-own-key and offline (mock) generations always cost 0 credits.
 */
export const PLANS: PlanDTO[] = [
  {
    id: "free",
    name: "Free",
    priceMonthlyUsd: 0,
    creditsPerMonth: 0,
    features: [
      "Welcome credits on sign-up",
      "Every model in the studio",
      "Bring your own provider keys — 0 credits per generation",
      "Director: one-shot films",
      "REST API + MCP server access",
    ],
  },
  {
    id: "creator",
    name: "Creator",
    priceMonthlyUsd: 12,
    creditsPerMonth: 1_500,
    features: [
      "1,500 credits every month (25% more than packs)",
      "Credits roll over and never expire",
      "Director: series up to 10 episodes",
      "Commercial use of your outputs",
      "Cancel any time",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    priceMonthlyUsd: 35,
    creditsPerMonth: 4_800,
    highlighted: true,
    features: [
      "4,800 credits every month (37% more than packs)",
      "Credits roll over and never expire",
      "Director: unlimited series + live channels",
      "Priority queue for shots",
      "Cancel any time",
    ],
  },
  {
    id: "studio",
    name: "Studio",
    priceMonthlyUsd: 99,
    creditsPerMonth: 15_000,
    features: [
      "15,000 credits every month (52% more than packs)",
      "Credits roll over and never expire",
      "Highest render concurrency",
      "Admin-managed platform keys for your team",
      "Cancel any time",
    ],
  },
];

export const CREDIT_PACKS: CreditPackDTO[] = [
  { id: "pack_500", name: "Starter", credits: 500, priceUsd: 5 },
  { id: "pack_1100", name: "Small", credits: 1_100, priceUsd: 10, bonusPercent: 10 },
  { id: "pack_2300", name: "Medium", credits: 2_300, priceUsd: 20, bonusPercent: 15 },
  { id: "pack_6000", name: "Large", credits: 6_000, priceUsd: 50, bonusPercent: 20 },
  { id: "pack_12500", name: "Studio", credits: 12_500, priceUsd: 100, bonusPercent: 25 },
];

export type PlanId = PlanDTO["id"];

export function getPlan(id: string | null | undefined): PlanDTO | undefined {
  return PLANS.find((p) => p.id === id);
}

export function getPack(id: string | null | undefined): CreditPackDTO | undefined {
  return CREDIT_PACKS.find((p) => p.id === id);
}
