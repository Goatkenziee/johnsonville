import { getSessionUser } from "@/server/auth/session";
import { AppShell } from "@/components/shell/app-shell";
import { MarketingFooter } from "@/components/marketing/footer";
import { MarketingHeader } from "@/components/marketing/header";

/** Public showcase: inside the studio shell when signed in, under the marketing header otherwise. */
export default async function ExploreLayout({ children }: LayoutProps<"/explore">) {
  const user = await getSessionUser().catch(() => null);
  if (user) return <AppShell user={user}>{children}</AppShell>;
  return (
    <div className="min-h-dvh bg-background">
      <MarketingHeader signedIn={false} />
      <main id="main">{children}</main>
      <MarketingFooter />
    </div>
  );
}
