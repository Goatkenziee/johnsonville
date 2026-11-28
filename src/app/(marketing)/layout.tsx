import { MarketingFooter } from "@/components/marketing/footer";

/** Marketing pages render their own header (it overlays the hero on "/"). */
export default function MarketingLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="min-h-dvh bg-background">
      {children}
      <MarketingFooter />
    </div>
  );
}
