/**
 * Runs once per Next.js server start. On the Node.js runtime it applies migrations,
 * registers providers + job handlers and, with WORKER_MODE=embedded (default), runs the
 * job worker inside the web process. Production can set WORKER_MODE=external and run
 * `pnpm worker` processes instead.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { boot } = await import("@/server/boot");
  await boot();
}
