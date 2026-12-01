import { Brand } from "@/components/shell/brand";
import { getShowcase } from "../(marketing)/_data";

/** Centered Booth panel over a dark still from the public showcase (plain black when there is none). */
export default async function AuthLayout({ children }: LayoutProps<"/">) {
  const items = await getShowcase(12);
  const still = items
    .map((g) => g.outputs.find((o) => o.kind === "image" || o.kind === "video"))
    .map((a) => (a ? (a.kind === "image" ? a.url : a.posterUrl ?? a.thumbnailUrl) : null))
    .find(Boolean);
  return (
    <div className="relative isolate flex min-h-dvh flex-col bg-background">
      {still ? (
        <div aria-hidden className="absolute inset-0 -z-10 overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={still} alt="" className="h-full w-full scale-105 object-cover opacity-30 blur-[2px]" />
          <div className="absolute inset-0 bg-black/55" />
        </div>
      ) : null}
      <header className="flex h-16 items-center px-4 md:px-8">
        <Brand />
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-4 pb-16 pt-[6vh] md:items-center md:pt-0">
        {children}
      </main>
    </div>
  );
}
