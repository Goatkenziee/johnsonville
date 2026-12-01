import { requireUser } from "@/server/auth/session";
import { AppShell } from "@/components/shell/app-shell";

export default async function StudioLayout({ children }: LayoutProps<"/app">) {
  const u = await requireUser("/app");
  const user = { id: u.id, name: u.name, email: u.email, image: u.image ?? null, role: u.role ?? "user" };
  return <AppShell user={user}>{children}</AppShell>;
}
