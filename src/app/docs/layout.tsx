import { getSessionUser } from "@/server/auth/session";
import { MarketingHeader } from "@/components/marketing/header";
import { MarketingFooter } from "@/components/marketing/footer";

export default async function DocsLayout({ children }: LayoutProps<"/docs">) {
  const user = await getSessionUser();
  return (
    <div className="min-h-dvh bg-background">
      <MarketingHeader signedIn={!!user} />
      {children}
      <MarketingFooter />
    </div>
  );
}
