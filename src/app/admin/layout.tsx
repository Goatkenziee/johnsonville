import Link from "next/link";
import { requireAdmin } from "@/server/auth/session";
import { Brand } from "@/components/shell/brand";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const u = await requireAdmin();
  return (
    <div className="min-h-dvh bg-background">
      <header className="flex h-14 items-center gap-4 border-b border-border px-4 sm:px-6">
        <Brand href="/app" />
        <span className="text-[13px] font-semibold text-muted">Admin</span>
        <span className="ml-auto hidden text-[13px] text-subtle sm:block">{u.email}</span>
        <Link href="/app" className="rounded-[6px] px-2 py-1 text-[13px] text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Back to studio
        </Link>
      </header>
      <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-6">{children}</main>
    </div>
  );
}
