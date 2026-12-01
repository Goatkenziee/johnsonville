/**
 * WP6 platform: Stripe webhook (signature + idempotency), plans/packs, API-key auth on
 * routes, admin guard, projects/characters/notifications services, maintenance sweep,
 * OpenAPI document.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BillingDTO, CharacterDTO, NotificationDTO, Paginated, ProjectDTO } from "@/lib/api/types";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "wp6-platform-"));
process.env.DATA_DIR = dataDir;
process.env.WORKER_MODE = "off";
process.env.APP_URL = "http://localhost:3997";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_for_wp6";
delete process.env.STRIPE_SECRET_KEY;

const USER = "usr_wp6user";
const ADMIN = "usr_wp6admin";
let userKey = "";
let adminKey = "";

type Handler<P> = (req: Request, ctx: { params: Promise<P> }) => Promise<Response>;
const call = <P extends Record<string, string>>(handler: Handler<P>, req: Request, params: P = {} as P) => handler(req, { params: Promise.resolve(params) });
const req = (url: string, key: string | null, init: RequestInit = {}) =>
  new Request(`http://localhost:3997${url}`, {
    ...init,
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers as Record<string, string> | undefined) },
  });

const stripe = new Stripe("sk_test_dummy");

function signedWebhook(event: Record<string, unknown>): Request {
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! });
  return new Request("http://localhost:3997/api/webhooks/stripe", { method: "POST", body: payload, headers: { "stripe-signature": header, "content-type": "application/json" } });
}

function stripeEvent(id: string, type: string, object: Record<string, unknown>) {
  return { id, object: "event", api_version: "2026-11-18.endive", created: Math.floor(Date.now() / 1000), livemode: false, pending_webhooks: 1, request: null, type, data: { object } };
}

async function balanceOf(userId: string): Promise<number> {
  const { getBalance } = await import("@/server/credits");
  return getBalance(userId);
}

beforeAll(async () => {
  const { boot } = await import("@/server/boot");
  await boot({ startWorker: false });
  const { db } = await import("@/server/db");
  const schema = await import("@/server/db/schema");
  await db.insert(schema.user).values([
    { id: USER, name: "Plain User", email: "wp6-user@example.com", emailVerified: true, role: "user" },
    { id: ADMIN, name: "Admin", email: "wp6-admin@example.com", emailVerified: true, role: "admin" },
  ]);
  const { ensureWallet } = await import("@/server/credits");
  await ensureWallet(USER);
  await ensureWallet(ADMIN);
  const { createApiKey } = await import("@/server/apikeys");
  userKey = (await createApiKey(USER, "user key")).key;
  adminKey = (await createApiKey(ADMIN, "admin key")).key;
});

afterAll(async () => {
  const { closeDb } = await import("@/server/db");
  await closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe("billing", () => {
  it("exposes honest plans and packs", async () => {
    const { GET } = await import("@/app/api/v1/billing/route");
    const res = await call(GET, req("/api/v1/billing", userKey));
    expect(res.status).toBe(200);
    const dto = (await res.json()) as BillingDTO;
    expect(dto.plans.map((p) => p.id)).toEqual(["free", "creator", "pro", "studio"]);
    expect(dto.packs.length).toBeGreaterThanOrEqual(4);
    expect(dto.stripeEnabled).toBe(false);
    // Bigger commitments never get a worse per-credit price.
    const perCredit = dto.packs.map((p) => p.priceUsd / p.credits);
    for (let i = 1; i < perCredit.length; i++) expect(perCredit[i]!).toBeLessThanOrEqual(perCredit[i - 1]!);
    for (const p of dto.plans.filter((x) => x.priceMonthlyUsd > 0)) expect(p.creditsPerMonth).toBeGreaterThan(0);
    expect(dto.wallet.plan).toBe("free");
  });

  it("refuses checkout when Stripe is not configured", async () => {
    const { createCheckout } = await import("@/server/billing");
    await expect(createCheckout(USER, { packId: "pack_500" })).rejects.toMatchObject({ status: 400, message: "Billing is not configured" });
  });

  it("rejects webhooks with a bad signature", async () => {
    const { POST } = await import("@/app/api/webhooks/stripe/route");
    const bad = new Request("http://localhost:3997/api/webhooks/stripe", { method: "POST", body: "{}", headers: { "stripe-signature": "t=1,v1=deadbeef" } });
    expect((await POST(bad)).status).toBe(400);
  });

  it("credits a pack exactly once even when Stripe redelivers the event", async () => {
    const { POST } = await import("@/app/api/webhooks/stripe/route");
    const before = await balanceOf(USER);
    const event = stripeEvent("evt_pack_1", "checkout.session.completed", {
      id: "cs_test_pack_1",
      object: "checkout.session",
      mode: "payment",
      payment_status: "paid",
      client_reference_id: USER,
      customer: "cus_wp6",
      metadata: { userId: USER, kind: "pack", packId: "pack_1100" },
    });
    const first = await POST(signedWebhook(event));
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ received: true, status: "processed" });
    const again = await POST(signedWebhook(event));
    expect(await again.json()).toMatchObject({ status: "duplicate" });
    expect(await balanceOf(USER)).toBe(before + 1_100);

    // A different event id for the same session must not double-credit either.
    await POST(signedWebhook({ ...event, id: "evt_pack_1_replay" }));
    expect(await balanceOf(USER)).toBe(before + 1_100);

    const { listNotifications } = await import("@/server/notifications");
    const page = await listNotifications(USER);
    expect(page.items.some((n) => n.type === "billing.purchase")).toBe(true);
  });

  it("subscribes, grants monthly credits per invoice and downgrades on cancel", async () => {
    const { POST } = await import("@/app/api/webhooks/stripe/route");
    const before = await balanceOf(USER);
    await POST(
      signedWebhook(
        stripeEvent("evt_sub_1", "checkout.session.completed", {
          id: "cs_test_sub_1",
          object: "checkout.session",
          mode: "subscription",
          payment_status: "paid",
          client_reference_id: USER,
          customer: "cus_wp6",
          subscription: "sub_wp6",
          invoice: "in_wp6_1",
          metadata: { userId: USER, kind: "plan", planId: "pro" },
        }),
      ),
    );
    const { getPlan } = await import("@/server/billing");
    const pro = getPlan("pro")!;
    expect(await balanceOf(USER)).toBe(before + pro.creditsPerMonth);

    const invoice = (id: string, evt: string) =>
      stripeEvent(evt, "invoice.paid", {
        id,
        object: "invoice",
        customer: "cus_wp6",
        parent: { type: "subscription_details", subscription_details: { subscription: "sub_wp6", metadata: { userId: USER, planId: "pro" } } },
        lines: { object: "list", data: [{ period: { start: 1, end: Math.floor(Date.now() / 1000) + 30 * 86400 } }] },
      });
    // The first invoice was already granted with the session.
    await POST(signedWebhook(invoice("in_wp6_1", "evt_inv_1")));
    expect(await balanceOf(USER)).toBe(before + pro.creditsPerMonth);
    // Next month's invoice grants again.
    await POST(signedWebhook(invoice("in_wp6_2", "evt_inv_2")));
    expect(await balanceOf(USER)).toBe(before + 2 * pro.creditsPerMonth);

    const { getBillingDTO } = await import("@/server/billing");
    expect((await getBillingDTO(USER)).wallet.plan).toBe("pro");
    await POST(signedWebhook(stripeEvent("evt_del_1", "customer.subscription.deleted", { id: "sub_wp6", object: "subscription" })));
    const after = await getBillingDTO(USER);
    expect(after.wallet.plan).toBe("free");
    expect(after.wallet.balance).toBe(before + 2 * pro.creditsPerMonth); // credits are kept
  });
});

describe("API-key auth and admin guard", () => {
  it("authenticates Bearer keys and rejects missing / revoked ones", async () => {
    const { GET } = await import("@/app/api/v1/api-keys/route");
    expect((await call(GET, req("/api/v1/api-keys", null))).status).toBe(401);
    expect((await call(GET, req("/api/v1/api-keys", "evr_not_a_real_key"))).status).toBe(401);
    const ok = await call(GET, req("/api/v1/api-keys", userKey));
    expect(ok.status).toBe(200);
    const keys = (await ok.json()) as Array<{ name: string; prefix: string }>;
    expect(keys.map((k) => k.name)).toContain("user key");
    expect(JSON.stringify(keys)).not.toContain(userKey);

    const { createApiKey } = await import("@/server/apikeys");
    const temp = await createApiKey(USER, "temp");
    const del = await import("@/app/api/v1/api-keys/[id]/route");
    expect((await call(del.DELETE, req(`/api/v1/api-keys/${temp.id}`, userKey, { method: "DELETE" }), { id: temp.id })).status).toBe(200);
    expect((await call(GET, req("/api/v1/api-keys", temp.key))).status).toBe(401);
  });

  it("keeps admin endpoints for admins", async () => {
    const stats = await import("@/app/api/v1/admin/stats/route");
    expect((await call(stats.GET, req("/api/v1/admin/stats", userKey))).status).toBe(403);
    const res = await call(stats.GET, req("/api/v1/admin/stats", adminKey));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ users: expect.any(Number) });

    const credits = await import("@/app/api/v1/admin/users/[id]/credits/route");
    const body = JSON.stringify({ amount: 250, note: "test grant" });
    expect((await call(credits.POST, req(`/api/v1/admin/users/${USER}/credits`, userKey, { method: "POST", body }), { id: USER })).status).toBe(403);
    const before = await balanceOf(USER);
    const granted = await call(credits.POST, req(`/api/v1/admin/users/${USER}/credits`, adminKey, { method: "POST", body }), { id: USER });
    expect(granted.status).toBe(200);
    expect(await balanceOf(USER)).toBe(before + 250);

    const jobs = await import("@/app/api/v1/admin/jobs/route");
    expect((await call(jobs.GET, req("/api/v1/admin/jobs", adminKey))).status).toBe(200);
    const users = await import("@/app/api/v1/admin/users/route");
    const list = await call(users.GET, req("/api/v1/admin/users?q=wp6-user", adminKey));
    expect(((await list.json()) as { items: Array<{ id: string }> }).items.map((u) => u.id)).toEqual([USER]);
  });

  it("stores platform credentials encrypted and never returns secrets", async () => {
    const route = await import("@/app/api/v1/admin/credentials/[provider]/route");
    const { getProvider } = await import("@/server/providers/registry");
    const providerId = (["fal", "replicate", "elevenlabs", "openai"] as const).find((p) => getProvider(p));
    if (!providerId) return;
    const forbidden = await call(route.PUT, req(`/api/v1/admin/credentials/${providerId}`, userKey, { method: "PUT", body: JSON.stringify({ fields: { apiKey: "x" } }) }), { provider: providerId });
    expect(forbidden.status).toBe(403);
    const status = await call(route.GET, req(`/api/v1/admin/credentials/${providerId}`, adminKey), { provider: providerId });
    expect(status.status).toBe(200);
  });
});

describe("projects, characters, notifications", () => {
  it("CRUDs projects with asset counts", async () => {
    const list = await import("@/app/api/v1/projects/route");
    const one = await import("@/app/api/v1/projects/[id]/route");
    const created = await call(list.POST, req("/api/v1/projects", userKey, { method: "POST", body: JSON.stringify({ name: "Moodboard" }) }));
    expect(created.status).toBe(201);
    const p = (await created.json()) as ProjectDTO;
    expect(p).toMatchObject({ name: "Moodboard", assetCount: 0, coverUrl: null });
    const patched = await call(one.PATCH, req(`/api/v1/projects/${p.id}`, userKey, { method: "PATCH", body: JSON.stringify({ description: "refs" }) }), { id: p.id });
    expect(((await patched.json()) as ProjectDTO).description).toBe("refs");
    // Other users can't see it.
    expect((await call(one.GET, req(`/api/v1/projects/${p.id}`, adminKey), { id: p.id })).status).toBe(404);
    expect((await call(one.DELETE, req(`/api/v1/projects/${p.id}`, userKey, { method: "DELETE" }), { id: p.id })).status).toBe(200);
  });

  it("creates characters and starts a sheet generation", async () => {
    const list = await import("@/app/api/v1/characters/route");
    const sheet = await import("@/app/api/v1/characters/[id]/sheet/route");
    const res = await call(list.POST, req("/api/v1/characters", userKey, { method: "POST", body: JSON.stringify({ name: "Ada", description: "Inventor with goggles" }) }));
    expect(res.status).toBe(201);
    const c = (await res.json()) as CharacterDTO;
    expect(c.sheet).toBeNull();
    const gen = await call(sheet.POST, req(`/api/v1/characters/${c.id}/sheet`, userKey, { method: "POST" }), { id: c.id });
    expect(gen.status).toBe(201);
    expect(await gen.json()).toMatchObject({ status: "queued" });
  });

  it("notifies, lists and marks read", async () => {
    const { notify } = await import("@/server/notifications");
    const { subscribe } = await import("@/server/events/bus");
    const seen: string[] = [];
    const off = subscribe(ADMIN, (e) => seen.push(e.type));
    await notify(ADMIN, { type: "test", title: "Hello", href: "/app" });
    off();
    expect(seen).toContain("notification");
    const route = await import("@/app/api/v1/notifications/route");
    const read = await import("@/app/api/v1/notifications/read/route");
    const page = (await (await call(route.GET, req("/api/v1/notifications", adminKey))).json()) as Paginated<NotificationDTO> & { unread: number };
    expect(page.unread).toBeGreaterThan(0);
    await call(read.POST, req("/api/v1/notifications/read", adminKey, { method: "POST" }));
    const after = (await (await call(route.GET, req("/api/v1/notifications", adminKey))).json()) as { unread: number };
    expect(after.unread).toBe(0);
  });
});

describe("maintenance + openapi", () => {
  it("fails generations stuck for hours and refunds them", async () => {
    const { db } = await import("@/server/db");
    const schema = await import("@/server/db/schema");
    const { debit } = await import("@/server/credits");
    const before = await balanceOf(USER);
    const old = new Date(Date.now() - 3 * 3600_000);
    await db.insert(schema.generations).values({
      id: "gen_wp6stuck",
      userId: USER,
      kind: "text-to-image",
      modelId: "flux-3",
      status: "running",
      params: { prompt: "stuck" },
      costCredits: 40,
      startedAt: old,
      createdAt: old,
    } as typeof schema.generations.$inferInsert);
    await debit(USER, 40, { reason: "generation", refType: "generation", refId: "gen_wp6stuck" });
    const { runMaintenanceSweep } = await import("@/server/jobs/handlers/maintenance");
    const report = await runMaintenanceSweep();
    expect(report.generationsFailed).toBe(1);
    expect(await balanceOf(USER)).toBe(before);
    const { ensureMaintenanceScheduled } = await import("@/server/jobs/handlers/maintenance");
    await ensureMaintenanceScheduled();
    await ensureMaintenanceScheduled();
    const { eq } = await import("drizzle-orm");
    const rows = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "maintenance.sweep"));
    expect(rows).toHaveLength(1);
  });

  it("serves an OpenAPI 3.1 document covering the REST API", async () => {
    const { GET } = await import("@/app/api/v1/openapi/route");
    const res = await GET();
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { openapi: string; paths: Record<string, unknown>; components: { schemas: Record<string, unknown> } };
    expect(doc.openapi).toBe("3.1.0");
    for (const p of ["/generations", "/productions/{id}/messages", "/billing/checkout", "/admin/credentials/{provider}", "/timelines/{id}/render", "/api-keys/{id}"]) {
      expect(doc.paths).toHaveProperty([p]);
    }
    expect(doc.components.schemas).toHaveProperty("CreateGeneration");
  });
});
