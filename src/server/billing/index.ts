import "server-only";
import Stripe from "stripe";
import { and, eq, or } from "drizzle-orm";
import { db } from "@/server/db";
import { creditTransactions, stripeEvents, user, wallets } from "@/server/db/schema";
import { credit, ensureWallet } from "@/server/credits";
import { env } from "@/server/env";
import { publish } from "@/server/events/bus";
import { HttpError, badRequest } from "@/server/http";
import { notifySafe } from "@/server/notifications";
import type { BillingDTO } from "@/lib/api/types";
import { CREDIT_PACKS, PLANS, getPack, getPlan, type PlanId } from "./catalog";

export { CREDIT_PACKS, PLANS, getPack, getPlan, type PlanId } from "./catalog";

/**
 * Billing: Stripe Checkout for credit packs (one-off payments) and monthly plans
 * (subscriptions with inline price_data, so no dashboard setup is needed), plus the
 * webhook processor that turns paid sessions / invoices into wallet credits.
 *
 * Idempotency: every webhook event id is claimed in `stripe_events` before processing
 * (released again if processing throws so Stripe's retry can succeed), and each grant is
 * additionally keyed by its Stripe object (`refType`/`refId` on the credit transaction), so
 * a session and the first invoice of the same subscription never double-credit.
 */

const STRIPE_API_VERSION = "2026-11-18.endive" as const;

const g = globalThis as unknown as { __everreelStripe?: { key: string; client: Stripe } };

export function stripeEnabled(): boolean {
  return !!env.STRIPE_SECRET_KEY;
}

/** Stripe client for API calls. Throws 400 when billing isn't configured. */
export function stripe(): Stripe {
  const key = env.STRIPE_SECRET_KEY;
  if (!key) throw new HttpError(400, "Billing is not configured", "billing_not_configured");
  return stripeClient(key);
}

function stripeClient(key: string): Stripe {
  if (!g.__everreelStripe || g.__everreelStripe.key !== key) {
    g.__everreelStripe = {
      key,
      client: new Stripe(key, { apiVersion: STRIPE_API_VERSION, maxNetworkRetries: 2, appInfo: { name: "studio-billing" } }),
    };
  }
  return g.__everreelStripe.client;
}

export async function getBillingDTO(userId: string): Promise<BillingDTO> {
  await ensureWallet(userId);
  const [w] = await db.select().from(wallets).where(eq(wallets.userId, userId)).limit(1);
  return {
    wallet: {
      balance: w?.balance ?? 0,
      plan: w?.plan ?? "free",
      planRenewsAt: w?.planRenewsAt?.toISOString() ?? null,
    },
    plans: PLANS,
    packs: CREDIT_PACKS,
    stripeEnabled: stripeEnabled(),
  };
}

export type CheckoutRequest = { packId: string } | { planId: string };

/**
 * Start a purchase. Packs → one-off Checkout. Plans → subscription Checkout; when the user
 * already has a subscription (change plan / cancel) they go to the Stripe billing portal
 * instead of being sold a second subscription.
 */
export async function createCheckout(userId: string, req: CheckoutRequest): Promise<{ url: string }> {
  const client = stripe();
  await ensureWallet(userId);
  const [w] = await db.select().from(wallets).where(eq(wallets.userId, userId)).limit(1);
  const [u] = await db.select({ email: user.email }).from(user).where(eq(user.id, userId)).limit(1);
  const base = env.APP_URL.replace(/\/+$/, "");
  const customer = w?.stripeCustomerId ?? undefined;

  if ("packId" in req) {
    const pack = getPack(req.packId);
    if (!pack) throw badRequest(`Unknown credit pack "${req.packId}"`);
    const session = await client.checkout.sessions.create({
      mode: "payment",
      client_reference_id: userId,
      ...(customer ? { customer } : { customer_email: u?.email, customer_creation: "always" as const }),
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: Math.round(pack.priceUsd * 100),
            product_data: {
              name: `${pack.credits.toLocaleString("en-US")} credits`,
              description: "One-time credit pack. Credits never expire.",
            },
          },
        },
      ],
      metadata: { userId, kind: "pack", packId: pack.id, credits: String(pack.credits) },
      success_url: `${base}/app/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}/app/billing?checkout=canceled`,
    });
    if (!session.url) throw new HttpError(502, "Stripe did not return a checkout URL", "stripe_error");
    return { url: session.url };
  }

  const plan = getPlan(req.planId);
  if (!plan) throw badRequest(`Unknown plan "${req.planId}"`);
  if (w?.stripeSubscriptionId && customer) {
    if (w.plan === plan.id) throw badRequest(`You're already on the ${plan.name} plan`);
    const portal = await client.billingPortal.sessions.create({ customer, return_url: `${base}/app/billing` });
    return { url: portal.url };
  }
  if (plan.id === "free") throw badRequest("You're already on the Free plan");
  const session = await client.checkout.sessions.create({
    mode: "subscription",
    client_reference_id: userId,
    ...(customer ? { customer } : { customer_email: u?.email }),
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: Math.round(plan.priceMonthlyUsd * 100),
          recurring: { interval: "month" },
          product_data: {
            name: `${plan.name} plan`,
            description: `${plan.creditsPerMonth.toLocaleString("en-US")} credits every month. Cancel any time.`,
          },
        },
      },
    ],
    metadata: { userId, kind: "plan", planId: plan.id },
    subscription_data: { metadata: { userId, planId: plan.id } },
    success_url: `${base}/app/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/app/billing?checkout=canceled`,
  });
  if (!session.url) throw new HttpError(502, "Stripe did not return a checkout URL", "stripe_error");
  return { url: session.url };
}

// ---------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------

/** Verify the signature and parse the event (raw body required). Throws 400 on failure. */
export function constructStripeEvent(rawBody: string | Buffer, signature: string | null): Stripe.Event {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new HttpError(400, "Stripe webhooks are not configured", "billing_not_configured");
  if (!signature) throw badRequest("Missing Stripe-Signature header");
  // Signature verification is local; the API key is only needed for API calls.
  const client = stripeClient(env.STRIPE_SECRET_KEY ?? "sk_webhook_verification_only");
  try {
    return client.webhooks.constructEvent(rawBody, signature, secret);
  } catch (err) {
    throw badRequest(`Invalid Stripe signature: ${err instanceof Error ? err.message : "verification failed"}`);
  }
}

export type WebhookResult = { status: "processed" | "duplicate" | "ignored"; type: string };

/** Process a verified event exactly once. */
export async function processStripeEvent(event: Stripe.Event): Promise<WebhookResult> {
  const claimed = await db
    .insert(stripeEvents)
    .values({ id: event.id, type: event.type })
    .onConflictDoNothing()
    .returning({ id: stripeEvents.id });
  if (!claimed[0]) return { status: "duplicate", type: event.type };
  try {
    const handled = await dispatch(event);
    return { status: handled ? "processed" : "ignored", type: event.type };
  } catch (err) {
    // Release the claim so Stripe's automatic retry can process it again.
    await db.delete(stripeEvents).where(eq(stripeEvents.id, event.id)).catch(() => {});
    throw err;
  }
}

async function dispatch(event: Stripe.Event): Promise<boolean> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return onCheckoutCompleted(event.data.object);
    case "invoice.paid":
      return onInvoicePaid(event.data.object);
    case "customer.subscription.deleted":
      return onSubscriptionDeleted(event.data.object);
    default:
      return false;
  }
}

const idOf = (v: string | { id: string } | null | undefined): string | null =>
  typeof v === "string" ? v : v && typeof v === "object" && "id" in v ? v.id : null;

async function alreadyGranted(userId: string, refType: string, refId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: creditTransactions.id })
    .from(creditTransactions)
    .where(and(eq(creditTransactions.userId, userId), eq(creditTransactions.refType, refType), eq(creditTransactions.refId, refId)))
    .limit(1);
  return !!row;
}

async function userExists(userId: string): Promise<boolean> {
  const [u] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId)).limit(1);
  return !!u;
}

async function grantPlanCredits(userId: string, planId: PlanId, invoiceId: string, renewsAt: Date | null): Promise<void> {
  const plan = getPlan(planId);
  if (!plan || plan.creditsPerMonth <= 0) return;
  if (renewsAt) await db.update(wallets).set({ planRenewsAt: renewsAt }).where(eq(wallets.userId, userId));
  if (await alreadyGranted(userId, "stripe_invoice", invoiceId)) return;
  await credit(userId, plan.creditsPerMonth, {
    reason: "subscription",
    refType: "stripe_invoice",
    refId: invoiceId,
    note: `${plan.name} plan — monthly credits`,
  });
  await notifySafe(userId, {
    type: "billing.subscription",
    title: `${plan.creditsPerMonth.toLocaleString("en-US")} ${plan.name} credits added`,
    body: "Your monthly plan credits are in your wallet. Unused credits roll over.",
    href: "/app/billing",
  });
}

async function onCheckoutCompleted(session: Stripe.Checkout.Session): Promise<boolean> {
  const userId = session.metadata?.userId ?? session.client_reference_id;
  if (!userId || !(await userExists(userId))) {
    console.warn(`[billing] checkout session ${session.id} has no known user`);
    return false;
  }
  await ensureWallet(userId);
  const customerId = idOf(session.customer);

  if (session.mode === "payment") {
    if (session.payment_status !== "paid") return false; // async methods complete later
    const pack = getPack(session.metadata?.packId);
    if (!pack) {
      console.warn(`[billing] checkout session ${session.id} references unknown pack`);
      return false;
    }
    if (customerId) await db.update(wallets).set({ stripeCustomerId: customerId }).where(eq(wallets.userId, userId));
    if (await alreadyGranted(userId, "stripe_session", session.id)) return true;
    await credit(userId, pack.credits, {
      reason: "purchase",
      refType: "stripe_session",
      refId: session.id,
      note: `${pack.name} credit pack`,
    });
    await notifySafe(userId, {
      type: "billing.purchase",
      title: `${pack.credits.toLocaleString("en-US")} credits added`,
      body: `Thanks for your purchase of the ${pack.name} pack.`,
      href: "/app/billing",
    });
    return true;
  }

  if (session.mode === "subscription") {
    const plan = getPlan(session.metadata?.planId);
    if (!plan) return false;
    await db
      .update(wallets)
      .set({
        plan: plan.id,
        stripeCustomerId: customerId ?? undefined,
        stripeSubscriptionId: idOf(session.subscription) ?? undefined,
      })
      .where(eq(wallets.userId, userId));
    publish({ type: "credits.updated", userId, data: { plan: plan.id } });
    // The first invoice is normally paid by the time the session completes; key the grant
    // by invoice id so the matching invoice.paid event doesn't credit again.
    const invoiceId = idOf(session.invoice);
    if (invoiceId && session.payment_status === "paid") await grantPlanCredits(userId, plan.id, invoiceId, null);
    return true;
  }
  return false;
}

async function onInvoicePaid(invoice: Stripe.Invoice): Promise<boolean> {
  const sub = invoice.parent?.subscription_details ?? null;
  const subscriptionId = idOf(sub?.subscription);
  if (!subscriptionId || !invoice.id) return false;
  const customerId = idOf(invoice.customer);
  const metaUser = sub?.metadata?.userId;
  const [w] = await db
    .select()
    .from(wallets)
    .where(
      or(
        eq(wallets.stripeSubscriptionId, subscriptionId),
        metaUser ? eq(wallets.userId, metaUser) : undefined,
        customerId ? eq(wallets.stripeCustomerId, customerId) : undefined,
      ),
    )
    .limit(1);
  if (!w) {
    console.warn(`[billing] invoice ${invoice.id} for unknown subscription ${subscriptionId}`);
    return false;
  }
  const planId = (getPlan(sub?.metadata?.planId)?.id ?? w.plan) as PlanId;
  if (w.plan !== planId || w.stripeSubscriptionId !== subscriptionId) {
    await db
      .update(wallets)
      .set({ plan: planId, stripeSubscriptionId: subscriptionId, stripeCustomerId: customerId ?? w.stripeCustomerId })
      .where(eq(wallets.userId, w.userId));
  }
  const periodEnd = invoice.lines?.data?.[0]?.period?.end;
  await grantPlanCredits(w.userId, planId, invoice.id, periodEnd ? new Date(periodEnd * 1000) : null);
  return true;
}

async function onSubscriptionDeleted(subscription: Stripe.Subscription): Promise<boolean> {
  const rows = await db
    .update(wallets)
    .set({ plan: "free", stripeSubscriptionId: null, planRenewsAt: null })
    .where(eq(wallets.stripeSubscriptionId, subscription.id))
    .returning({ userId: wallets.userId });
  for (const r of rows) {
    publish({ type: "credits.updated", userId: r.userId, data: { plan: "free" } });
    await notifySafe(r.userId, {
      type: "billing.subscription_ended",
      title: "Your subscription has ended",
      body: "You're now on the Free plan. Your remaining credits stay in your wallet.",
      href: "/app/billing",
    });
  }
  return rows.length > 0;
}
