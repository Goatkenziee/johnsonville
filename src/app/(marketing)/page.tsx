import { getSessionUser } from "@/server/auth/session";
import { MarketingHeader } from "@/components/marketing/header";
import { Hero } from "@/components/marketing/hero";
import { Constellation, Conversation, Lineup, Numbers, Story, Styles } from "@/components/marketing/landing/lazy";
import { Faq, FinalCta, PricingTeaser } from "@/components/marketing/sections";
import { getLineup, getShowcase, getStats, getStyleCards, toShowcaseMedia } from "./_data";

export default async function LandingPage() {
  const [user, items, styles] = await Promise.all([getSessionUser().catch(() => null), getShowcase(40), getStyleCards()]);
  const signedIn = !!user;
  const media = toShowcaseMedia(items);
  const stats = getStats();
  return (
    <>
      <MarketingHeader signedIn={signedIn} overlay />
      <main id="main" className="overflow-x-clip">
        <Hero media={media} signedIn={signedIn} />
        <Story media={media} />
        <Conversation media={media} />
        <Lineup models={getLineup(items)} total={stats.models} />
        <Styles styles={styles} />
        <Constellation signedIn={signedIn} />
        <Numbers stats={stats} />
        <PricingTeaser />
        <Faq />
        <FinalCta signedIn={signedIn} />
      </main>
    </>
  );
}
