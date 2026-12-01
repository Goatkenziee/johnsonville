import { ensureWallet } from "@/server/credits";
import { env } from "@/server/env";
import { json, route } from "@/server/http";
import { providerStatus } from "@/server/providers/registry";
import type { MeDTO } from "@/lib/api/types";

async function llmConfigured(): Promise<boolean> {
  try {
    const { llmAvailable } = await import("@/server/llm");
    return llmAvailable();
  } catch {
    return false;
  }
}

/** GET /api/v1/me — the signed-in user, wallet, provider availability, LLM + mock status. */
export const GET = route(async (_req, { principal }) => {
  const userId = principal.user.id;
  const [wallet, providers, llm] = await Promise.all([ensureWallet(userId), providerStatus(userId), llmConfigured()]);
  const body: MeDTO = {
    user: principal.user,
    wallet: { balance: wallet.balance, plan: wallet.plan },
    providers,
    llm,
    mockMode: env.MOCK_MODE,
  };
  return json(body, { headers: { "cache-control": "no-store" } });
});
