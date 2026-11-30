"use client";
/** /app/developers: API keys, MCP endpoint + Claude config, REST quickstart. */
import * as React from "react";
import Link from "next/link";
import { PageFrame } from "@/components/tools/kit";
import { ApiKeysPanel, McpInstall, RestQuickstart } from "@/components/integrations/developer";

export function DevelopersView() {
  const [key, setKey] = React.useState<string | undefined>();
  return (
    <PageFrame
      title="Developers"
      lede={
        <>
          Connect Claude to this studio, or generate from your own code. More connections live in <Link href="/app/integrations" className="text-grade hover:underline">Integrations</Link>.
        </>
      }
      width="max-w-5xl"
    >
      <div className="grid gap-10">
        <ApiKeysPanel onCreated={setKey} />
        <section aria-labelledby="mcp-h" className="border-t border-border pt-8">
          <h2 id="mcp-h" className="mb-1 text-[16px] font-semibold">
            MCP server
          </h2>
          <p className="mb-4 max-w-[64ch] text-[13.5px] text-muted">Claude can list models, estimate cost, generate images, video and audio, and start or steer Director productions.</p>
          <McpInstall keyValue={key} />
        </section>
        <section aria-labelledby="rest-h" className="border-t border-border pt-8">
          <h2 id="rest-h" className="mb-3 text-[16px] font-semibold">
            REST quickstart
          </h2>
          <RestQuickstart keyValue={key} />
          <p className="mt-2 text-sm text-muted">
            Every endpoint is described in the <Link href="/docs#api" className="text-grade hover:underline">API reference</Link>.
          </p>
        </section>
      </div>
    </PageFrame>
  );
}
