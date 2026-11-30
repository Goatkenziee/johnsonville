import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { ApiReference } from "@/components/docs/api-reference";

export const metadata: Metadata = { title: "Docs", description: `Get started, run the Director, connect Claude and call the ${BRAND.name} API.` };

const TOC = [
  ["start", "Getting started"],
  ["director", "Director guide"],
  ["api", "API reference"],
  ["mcp", "Connect Claude"],
  ["self-host", "Self-hosting"],
] as const;

function Code({ children }: { children: string }) {
  return (
    <pre tabIndex={0} className="overflow-x-auto rounded-[6px] border border-border bg-surface p-3.5 text-[12.5px] leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <code>{children}</code>
    </pre>
  );
}

function H2({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="t-title mb-4 scroll-mt-24 border-t border-border pt-10 text-[26px] text-fg first:border-t-0 first:pt-0">
      {children}
    </h2>
  );
}

export default function DocsPage() {
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 pb-24 pt-24 sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)]">
      <nav aria-label="Docs sections" className="lg:sticky lg:top-24 lg:self-start">
        <ul className="flex gap-1 overflow-x-auto lg:grid">
          {TOC.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="block whitespace-nowrap rounded-[6px] px-3 py-1.5 text-[13.5px] text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <article className="min-w-0 max-w-[760px] text-[15px] leading-relaxed text-muted [&_h3]:mb-2 [&_h3]:mt-8 [&_h3]:text-[16px] [&_h3]:font-semibold [&_h3]:text-fg [&_li]:mb-1 [&_p]:mb-4 [&_strong]:text-fg">
        <header className="mb-10">
          <h1 className="t-title text-[34px] text-fg">Docs</h1>
          <p className="mt-2">Everything to go from one prompt to a finished film, and to drive {BRAND.name} from Claude or your own code.</p>
        </header>

        <H2 id="start">Getting started</H2>
        <p>
          <Link href="/signup" className="text-grade hover:underline">Create an account</Link>, then open the studio. Every model works from day one: with no provider keys the studio runs an offline preview that returns real images, video and audio, so you can try every tool before paying anything.
        </p>
        <ol className="mb-4 list-decimal space-y-1 pl-5">
          <li>Pick <strong>Image</strong> or <strong>Video</strong>, choose a model, describe the shot and press Generate.</li>
          <li>Create a <Link href="/app/characters" className="text-grade hover:underline">character</Link> once and type <code className="t-data">@name</code> in any prompt to keep the same face.</li>
          <li>Use <Link href="/app/templates" className="text-grade hover:underline">templates</Link> for ready-made results, and <Link href="/app/enhance" className="text-grade hover:underline">Upscale and edit</Link> to finish them.</li>
          <li>Add your own provider keys in <Link href="/app/integrations#providers" className="text-grade hover:underline">Integrations</Link> to generate without spending credits.</li>
        </ol>

        <H2 id="director">Director guide</H2>
        <p>The Director turns one line into a film, a series or an endless channel. It plans, shoots, checks every take, edits the episode and publishes it.</p>
        <h3>The stages</h3>
        <ol className="mb-4 list-decimal space-y-1 pl-5">
          <li><strong>Bible.</strong> The story, characters, locations and rules. Approve it or edit it.</li>
          <li><strong>Casting.</strong> A character sheet per role and a plate per location, so every shot looks like the same film.</li>
          <li><strong>Script and shots.</strong> Each shot is generated, checked against the cast sheets, and retried or switched to another model when it fails.</li>
          <li><strong>Edit.</strong> Cut, transitions, dialogue, score and subtitles on a timeline you can open and override.</li>
          <li><strong>Publish.</strong> Episodes go to your channel. Series and endless channels plan the next episode while the current one renders.</li>
        </ol>
        <h3>Steering</h3>
        <p>Send a note any time from the Director chat. It applies to the next episode, the current episode or the remaining shots. Pause, resume or stop whenever you like, and set a credit budget so a long run never surprises you.</p>
        <p><Link href="/app/director/new" className="text-grade hover:underline">Start a film</Link></p>

        <H2 id="api">API reference</H2>
        <p>The REST API lives under <code className="t-data">/api/v1</code>. Authenticate with a session cookie or <code className="t-data">Authorization: Bearer evr_…</code> using a key from <Link href="/app/developers" className="text-grade hover:underline">Developers</Link>. Lists are paginated with <code className="t-data">cursor</code> and <code className="t-data">limit</code>.</p>
        <Code>{`curl https://YOUR_HOST/api/v1/generations \\
  -H "Authorization: Bearer evr_..." \\
  -H "content-type: application/json" \\
  -d '{"kind":"text-to-image","modelId":"nano-banana-pro","params":{"prompt":"a lighthouse at dusk"}}'

# then poll
curl https://YOUR_HOST/api/v1/generations/GENERATION_ID -H "Authorization: Bearer evr_..."`}</Code>
        <ApiReference />

        <H2 id="mcp">Connect Claude</H2>
        <p>{BRAND.name} runs an MCP server so Claude can list models, estimate cost, generate, and start or steer Director productions on your account.</p>
        <ol className="mb-4 list-decimal space-y-1 pl-5">
          <li>Create a key in <Link href="/app/developers" className="text-grade hover:underline">Developers</Link>.</li>
          <li>In Claude Code, run the command shown there:</li>
        </ol>
        <Code>{`claude mcp add --transport http cutprint https://YOUR_HOST/api/mcp/mcp \\
  --header "Authorization: Bearer evr_..."`}</Code>
        <p className="mt-4">For Claude Desktop, add the JSON config from the same page and restart. Then ask: &quot;Make a 30 second trailer for a heist film and show me the cost first.&quot;</p>
        <p>To use your own accounts the other way round, connect Higgsfield or any MCP server in <Link href="/app/integrations" className="text-grade hover:underline">Integrations</Link>.</p>

        <H2 id="self-host">Self-hosting</H2>
        <p>The app is a single Next.js service with an embedded job worker. It needs Node.js, FFmpeg and Postgres (or the embedded database for small installs).</p>
        <Code>{`pnpm install
cp .env.example .env     # set APP_URL, auth secret and any provider keys
pnpm build && pnpm start`}</Code>
        <p className="mt-4">Set <code className="t-data">DATABASE_URL</code> for Postgres and an S3 compatible bucket for storage in production. Provider keys are optional: add them in the environment for everyone, or let each user bring their own. The repository&apos;s <code className="t-data">README</code> and <code className="t-data">docs/ARCHITECTURE.md</code> cover every setting, the job system and the live channel.</p>
      </article>
    </div>
  );
}
