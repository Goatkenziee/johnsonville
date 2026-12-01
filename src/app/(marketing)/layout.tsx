import "lenis/dist/lenis.css";
import "./marketing.css";
import { MarketingFooter } from "@/components/marketing/footer";
import { SmoothScroll } from "@/components/marketing/smooth-scroll";

/** Marketing pages render their own header (it overlays the hero on "/"). */
export default function MarketingLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="mk min-h-dvh bg-background">
      <a href="#main" className="sr-only z-[60] rounded-md bg-fg px-3 py-2 text-sm font-semibold text-background focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
        Skip to content
      </a>
      <SmoothScroll />
      {children}
      <MarketingFooter />
    </div>
  );
}
