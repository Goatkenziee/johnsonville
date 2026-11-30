"use client";
/** /app/integrations: accounts, MCP servers, model providers, Claude and developers, embeds. */
import { PageFrame } from "@/components/tools/kit";
import { AccountsSection, McpSection } from "./connections";
import { DeveloperSection, EmbedSection } from "./developer";
import { ProvidersSection } from "./providers";

const NAV = [
  ["accounts", "Accounts"],
  ["mcp", "MCP servers"],
  ["providers", "Model providers"],
  ["developers", "Claude and developers"],
  ["embeds", "Webhooks and embeds"],
] as const;

export function IntegrationsHub() {
  return (
    <PageFrame title="Integrations" lede="Connect the accounts, models and tools you already use. Everything here works with the same library and credits." width="max-w-6xl">
      <nav aria-label="Sections" className="-mt-2 mb-8 flex gap-1 overflow-x-auto border-b border-border pb-3 [scrollbar-width:none]">
        {NAV.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="h-8 shrink-0 rounded-[6px] px-3 text-[13px] font-[560] leading-8 text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {label}
          </a>
        ))}
      </nav>
      <div className="grid gap-10">
        <AccountsSection />
        <McpSection />
        <ProvidersSection />
        <DeveloperSection />
        <EmbedSection />
      </div>
    </PageFrame>
  );
}
