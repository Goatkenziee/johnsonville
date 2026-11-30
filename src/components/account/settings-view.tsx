"use client";
/** /app/settings: profile, password and shortcuts to the integrations hub. Kept small on purpose. */
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, ChevronRight, KeyRound, Plug, Terminal } from "lucide-react";
import { Field } from "@/components/create/fields";
import { Avatar, Button, Input, toast } from "@/components/ui";
import { PageFrame, ToolTabs, useTabParam, type ToolTab } from "@/components/tools/kit";
import { Card } from "@/components/integrations/parts";
import { useMe } from "@/hooks/use-me";
import { api, ApiError, qk } from "@/lib/api/client";
import { authClient } from "@/lib/auth-client";

type Tab = "profile" | "providers" | "connections" | "developers";
const TABS: ToolTab<Tab>[] = [
  { value: "profile", label: "Profile" },
  { value: "providers", label: "Providers" },
  { value: "connections", label: "Connections" },
  { value: "developers", label: "Developers" },
];

const LINKS: Record<Exclude<Tab, "profile">, { href: string; title: string; body: string; icon: typeof Plug; cta: string }> = {
  providers: { href: "/app/integrations#providers", title: "Provider keys", body: "Bring your own key for any model provider. Generations on your key cost no credits.", icon: KeyRound, cta: "Open provider keys" },
  connections: { href: "/app/integrations#mcp", title: "Connections", body: "Connect your Higgsfield account or any MCP server. Their models show up in every picker.", icon: Plug, cta: "Open connections" },
  developers: { href: "/app/developers", title: "Developers", body: "API keys, the MCP endpoint for Claude Code and Claude Desktop, and a REST quickstart.", icon: Terminal, cta: "Open developers" },
};

export function SettingsView() {
  const [tab, setTab] = useTabParam(TABS, "profile");
  return (
    <PageFrame title="Settings" width="max-w-3xl">
      <ToolTabs tabs={TABS} value={tab} onChange={setTab} label="Settings sections" className="mb-6" />
      {tab === "profile" ? (
        <div className="grid gap-8">
          <Profile />
          <Password />
        </div>
      ) : (
        <LinkCard {...LINKS[tab]} />
      )}
    </PageFrame>
  );
}

function LinkCard({ href, title, body, icon: Icon, cta }: (typeof LINKS)[keyof typeof LINKS]) {
  return (
    <Link href={href} className="group flex items-center gap-4 rounded-[6px] border border-border bg-surface p-5 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Icon className="size-5 text-subtle" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className="block text-[13.5px] text-muted">{body}</span>
      </span>
      <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-grade">
        {cta} <ChevronRight className="size-4" aria-hidden />
      </span>
    </Link>
  );
}

function Profile() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const router = useRouter();
  const [name, setName] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const value = name ?? me?.user.name ?? "";

  const update = async (patch: { name?: string; image?: string }) => {
    const r = await authClient.updateUser(patch);
    if (r.error) throw new Error(r.error.message ?? "Couldn't save.");
    await qc.invalidateQueries({ queryKey: qk.me });
    router.refresh();
  };
  const saveName = async () => {
    setBusy(true);
    try {
      await update({ name: value.trim() });
      toast.success("Profile saved");
      setName(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  };
  const upload = async (f?: File) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) return toast.error("Choose an image file.");
    try {
      const a = await api.upload(f);
      await update({ image: a.url });
      toast.success("Photo updated");
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Upload failed.");
    }
  };
  return (
    <section aria-labelledby="profile-h">
      <h2 id="profile-h" className="mb-4 text-[16px] font-semibold">
        Profile
      </h2>
      <Card className="grid gap-5 p-5">
        <div className="flex items-center gap-4">
          <Avatar src={me?.user.image} name={me?.user.name ?? "?"} size={64} />
          <div>
            <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
              <Camera /> Change photo
            </Button>
            <p className="mt-1.5 text-xs text-subtle">PNG, JPG or WebP</p>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-label="Profile photo" onChange={(e) => void upload(e.target.files?.[0])} />
          </div>
        </div>
        <Field label="Name" htmlFor="pf-name">
          <Input id="pf-name" value={value} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </Field>
        <Field label="Email" htmlFor="pf-email">
          <Input id="pf-email" value={me?.user.email ?? ""} disabled readOnly />
        </Field>
        <div>
          <Button variant="secondary" disabled={busy || name === null || !value.trim()} onClick={() => void saveName()}>
            {busy ? "Saving" : "Save changes"}
          </Button>
        </div>
      </Card>
    </section>
  );
}

function Password() {
  const [cur, setCur] = React.useState("");
  const [next, setNext] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const invalid = !cur ? "Enter your current password." : next.length < 8 ? "Use at least 8 characters." : cur === next ? "Choose a different password." : null;
  return (
    <section aria-labelledby="pw-h">
      <h2 id="pw-h" className="mb-4 text-[16px] font-semibold">
        Password
      </h2>
      <Card className="p-5">
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (invalid) return;
            setBusy(true);
            const r = await authClient.changePassword({ currentPassword: cur, newPassword: next, revokeOtherSessions: true });
            setBusy(false);
            if (r.error) toast.error(r.error.message ?? "Couldn't change the password.");
            else {
              toast.success("Password changed");
              setCur("");
              setNext("");
            }
          }}
        >
          <Field label="Current password" htmlFor="pw-cur">
            <Input id="pw-cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
          </Field>
          <Field label="New password" htmlFor="pw-new" hint="8 characters or more">
            <Input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          </Field>
          <div className="flex items-center gap-3">
            <Button type="submit" variant="secondary" disabled={!!invalid || busy}>
              {busy ? "Changing" : "Change password"}
            </Button>
            {invalid && (cur || next) ? <span className="text-xs text-muted">{invalid}</span> : null}
          </div>
        </form>
      </Card>
    </section>
  );
}
