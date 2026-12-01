import "server-only";
import { z } from "zod";
import { and, desc, eq, gte, ilike, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { generations, jobs, productions, providerCredentials, user, wallets, type JobRow } from "@/server/db/schema";
import { paginateByCreatedAt } from "@/server/assets/pagination";
import { credit, debit, ensureWallet, getBalance } from "@/server/credits";
import { HttpError, badRequest, notFound } from "@/server/http";
import { jobSignal } from "@/server/jobs/queue";
import { getProvider, providerStatus } from "@/server/providers/registry";
import { encryptJson } from "@/server/security/crypto";
import { notifySafe } from "@/server/notifications";
import { newId } from "@/lib/ids";
import type { AdminStatsDTO, JobDTO, Paginated } from "@/lib/api/types";
import { PROVIDER_IDS, type ProviderId } from "@/lib/types/generation";

/** Admin console services (all callers must already be authorized as admins). */

export interface AdminUserDTO {
  id: string;
  name: string;
  email: string;
  role: string;
  balance: number;
  plan: string;
  createdAt: string;
}

const ACTIVE_PRODUCTION_STATUSES = ["planning", "casting", "awaiting_approval", "producing", "editing", "publishing"] as const;
const JOB_STATUSES = ["queued", "running", "waiting", "succeeded", "failed", "canceled"] as const;

export async function getAdminStats(): Promise<AdminStatsDTO> {
  const since = new Date(Date.now() - 24 * 60 * 60_000);
  const [[users], [gens], [failed], [active], queueRows, providers] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(user),
    db.select({ n: sql<number>`count(*)::int` }).from(generations).where(gte(generations.createdAt, since)),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(generations)
      .where(and(gte(generations.createdAt, since), eq(generations.status, "failed"))),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(productions)
      .where(inArray(productions.status, [...ACTIVE_PRODUCTION_STATUSES])),
    db.select({ status: jobs.status, n: sql<number>`count(*)::int` }).from(jobs).groupBy(jobs.status),
    providerStatus(null),
  ]);
  const queue: Record<string, number> = Object.fromEntries(JOB_STATUSES.map((s) => [s, 0]));
  for (const r of queueRows) queue[r.status] = Number(r.n);
  return {
    users: Number(users?.n ?? 0),
    generations24h: Number(gens?.n ?? 0),
    failed24h: Number(failed?.n ?? 0),
    activeProductions: Number(active?.n ?? 0),
    queue,
    providers,
  };
}

export function toJobDTO(j: JobRow): JobDTO {
  return {
    id: j.id,
    type: j.type,
    status: j.status,
    attempts: j.attempts,
    maxAttempts: j.maxAttempts,
    progress: j.progress,
    error: j.error,
    userId: j.userId,
    refType: j.refType,
    refId: j.refId,
    runAt: j.runAt.toISOString(),
    createdAt: j.createdAt.toISOString(),
    updatedAt: j.updatedAt.toISOString(),
  };
}

export const listJobsQuery = z.object({
  status: z.enum(JOB_STATUSES).optional(),
  type: z.string().max(100).optional(),
  userId: z.string().max(100).optional(),
});

export async function listJobs(
  q: z.infer<typeof listJobsQuery> & { limit?: number; cursor?: Date | null },
): Promise<Paginated<JobDTO>> {
  const page = await paginateByCreatedAt(q.limit ?? 50, q.cursor ?? null, (range) => {
    const where = and(
      q.status ? eq(jobs.status, q.status) : undefined,
      q.type ? eq(jobs.type, q.type) : undefined,
      q.userId ? eq(jobs.userId, q.userId) : undefined,
      range.before ? lt(jobs.createdAt, range.before) : undefined,
      range.from ? gte(jobs.createdAt, range.from) : undefined,
    );
    const query = db.select().from(jobs).where(where).orderBy(desc(jobs.createdAt), desc(jobs.id));
    return range.limit === null ? query : query.limit(range.limit);
  });
  return { items: page.items.map(toJobDTO), nextCursor: page.nextCursor };
}

/** Re-queue a failed or canceled job with a fresh attempt budget. */
export async function retryJob(id: string): Promise<JobDTO> {
  const [row] = await db
    .update(jobs)
    .set({
      status: "queued",
      attempts: 0,
      error: null,
      finishedAt: null,
      lockedBy: null,
      lockedUntil: null,
      runAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(jobs.id, id), inArray(jobs.status, ["failed", "canceled"])))
    .returning();
  if (!row) {
    const [existing] = await db.select({ status: jobs.status }).from(jobs).where(eq(jobs.id, id)).limit(1);
    if (!existing) throw notFound("Job");
    throw new HttpError(409, `Only failed or canceled jobs can be retried (job is ${existing.status})`, "not_retryable");
  }
  jobSignal().emit("enqueued", row.type);
  return toJobDTO(row);
}

export const listUsersQuery = z.object({ q: z.string().trim().max(200).optional() });

export async function listUsers(q: { q?: string; limit?: number; cursor?: Date | null }): Promise<Paginated<AdminUserDTO>> {
  const term = q.q?.trim();
  const pattern = term ? `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const page = await paginateByCreatedAt(q.limit ?? 50, q.cursor ?? null, (range) => {
    const where = and(
      pattern ? or(ilike(user.email, pattern), ilike(user.name, pattern), eq(user.id, term!)) : undefined,
      range.before ? lt(user.createdAt, range.before) : undefined,
      range.from ? gte(user.createdAt, range.from) : undefined,
    );
    const query = db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
        balance: wallets.balance,
        plan: wallets.plan,
      })
      .from(user)
      .leftJoin(wallets, eq(wallets.userId, user.id))
      .where(where)
      .orderBy(desc(user.createdAt), desc(user.id));
    return range.limit === null ? query : query.limit(range.limit);
  });
  return {
    items: page.items.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role ?? "user",
      balance: u.balance ?? 0,
      plan: u.plan ?? "free",
      createdAt: u.createdAt.toISOString(),
    })),
    nextCursor: page.nextCursor,
  };
}

export const grantCreditsSchema = z.object({
  /** Positive grants credits, negative removes them (never below zero). */
  amount: z
    .number()
    .int()
    .min(-10_000_000)
    .max(10_000_000)
    .refine((n) => n !== 0, "Amount must not be zero"),
  note: z.string().trim().max(500).optional(),
});

export async function adjustUserCredits(adminId: string, userId: string, input: z.infer<typeof grantCreditsSchema>): Promise<{ balance: number }> {
  const [u] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId)).limit(1);
  if (!u) throw notFound("User");
  await ensureWallet(userId);
  const note = input.note || (input.amount > 0 ? "Credits granted by an admin" : "Credits adjusted by an admin");
  if (input.amount > 0) {
    const balance = await credit(userId, input.amount, { reason: "admin_grant", refType: "admin", refId: adminId, note });
    await notifySafe(userId, {
      type: "billing.grant",
      title: `${input.amount.toLocaleString("en-US")} credits added to your wallet`,
      body: input.note || null,
      href: "/app/billing",
    });
    return { balance };
  }
  const current = await getBalance(userId);
  const amount = Math.min(current, -input.amount);
  if (amount <= 0) return { balance: current };
  const balance = await debit(userId, amount, { reason: "adjustment", refType: "admin", refId: adminId, note });
  return { balance };
}

export const platformCredentialSchema = z.object({
  fields: z.record(z.string().min(1).max(100), z.string().max(10_000)),
  label: z.string().trim().max(120).optional(),
});

function asProviderId(provider: string): ProviderId {
  if (!(PROVIDER_IDS as readonly string[]).includes(provider) || provider === "mock") {
    throw notFound("Provider");
  }
  const id = provider as ProviderId;
  if (!getProvider(id)) throw notFound("Provider");
  return id;
}

/**
 * Save the platform-wide key for a provider (provider_credentials row with userId null,
 * AES-GCM encrypted). Platform keys serve every user without BYOK, billed in credits.
 */
export async function savePlatformCredential(provider: string, input: z.infer<typeof platformCredentialSchema>): Promise<{ ok: true; hint: string | null }> {
  const id = asProviderId(provider);
  const adapter = getProvider(id)!;
  const allowed = new Map(adapter.info.credentialFields.map((f) => [f.key, f]));
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.fields)) {
    if (!allowed.has(k)) throw badRequest(`Unknown field "${k}" for ${adapter.info.label}`);
    const value = v.trim();
    if (value) fields[k] = value;
  }
  for (const f of adapter.info.credentialFields) {
    if (!f.optional && !fields[f.key]) throw badRequest(`${f.label} is required`);
  }
  const firstSecret = adapter.info.credentialFields.find((f) => f.secret && fields[f.key]);
  const hint = firstSecret ? `…${fields[firstSecret.key]!.slice(-4)}` : null;
  const secret = encryptJson(fields);
  // (userId IS NULL) rows don't conflict on the unique index, so upsert by hand.
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: providerCredentials.id })
      .from(providerCredentials)
      .where(and(isNull(providerCredentials.userId), eq(providerCredentials.provider, id)))
      .limit(1);
    if (existing) {
      await tx
        .update(providerCredentials)
        .set({ secret, hint, label: input.label ?? null, status: "unknown", statusMessage: null, updatedAt: sql`now()` })
        .where(eq(providerCredentials.id, existing.id));
    } else {
      await tx.insert(providerCredentials).values({ id: newId("crd"), userId: null, provider: id, secret, hint, label: input.label ?? null });
    }
  });
  return { ok: true, hint };
}

export async function deletePlatformCredential(provider: string): Promise<void> {
  const id = asProviderId(provider);
  await db.delete(providerCredentials).where(and(isNull(providerCredentials.userId), eq(providerCredentials.provider, id)));
}

export async function getPlatformCredentialStatus(provider: string): Promise<{
  provider: ProviderId;
  label: string;
  configured: boolean;
  source: "admin" | "env" | null;
  hint: string | null;
  fields: Array<{ key: string; label: string; secret: boolean; optional?: boolean; placeholder?: string; help?: string }>;
}> {
  const id = asProviderId(provider);
  const adapter = getProvider(id)!;
  const [row] = await db
    .select({ hint: providerCredentials.hint })
    .from(providerCredentials)
    .where(and(isNull(providerCredentials.userId), eq(providerCredentials.provider, id)))
    .limit(1);
  const fromEnv = !!adapter.envCredentials();
  return {
    provider: id,
    label: adapter.info.label,
    configured: !!row || fromEnv,
    source: row ? "admin" : fromEnv ? "env" : null,
    hint: row?.hint ?? null,
    fields: adapter.info.credentialFields,
  };
}
