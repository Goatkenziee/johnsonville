import { getSessionUser } from "@/server/auth/session";
import { MarketingHeader } from "@/components/marketing/header";
import { Hero } from "@/components/marketing/hero";
import { ChecksSection, ClosingCta, DirectorSection, Faq, ModelsSection, PricingTeaser } from "@/components/marketing/sections";
import { getShowcase } from "./_data";

export default async function LandingPage() {
  const [user, items] = await Promise.all([getSessionUser().catch(() => null), getShowcase(40)]);
  const signedIn = !!user;
  return (
    <>
      <MarketingHeader signedIn={signedIn} overlay />
      <main id="main">
        <Hero items={items} signedIn={signedIn} />
        <DirectorSection />
        <ChecksSection items={items} />
        <ModelsSection />
        <PricingTeaser />
        <Faq />
        <ClosingCta signedIn={signedIn} />
      </main>
    </>
  );
}
