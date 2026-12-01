import "server-only";
import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { creditTransactions, wallets, type CreditReason } from "@/server/db/schema";
import { env } from "@/server/env";
import { publish } from "@/server/events/bus";
import { newId } from "@/lib/ids";

export interface CreditRef {
  reason: CreditReason;
  refType?: string;
  refId?: string;
  note?: string;
}

export class InsufficientCreditsError extends Error {
  constructor(
    public required: number,
    public balance: number,
  ) {
    super(`Insufficient credits: ${required} required, ${balance} available`);
    this.name = "InsufficientCreditsError";
  }
}

/** Create the wallet (with the signup bonus) if it doesn't exist yet. Idempotent. */
export async function ensureWallet(userId: string): Promise<{ balance: number; plan: string }> {
  const inserted = await db
    .insert(wallets)
    .values({ userId, balance: env.SIGNUP_CREDITS, plan: "free" })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) {
    if (env.SIGNUP_CREDITS > 0) {
      await db.insert(creditTransactions).values({
        id: newId("txn"),
        userId,
        delta: env.SIGNUP_CREDITS,
        balanceAfter: env.SIGNUP_CREDITS,
        reason: "signup_bonus",
        note: "Welcome credits",
      });
    }
    return { balance: inserted[0].balance, plan: inserted[0].plan };
  }
  const [w] = await db.select().from(wallets).where(eq(wallets.userId, userId)).limit(1);
  return { balance: w?.balance ?? 0, plan: w?.plan ?? "free" };
}

export async function getBalance(userId: string): Promise<number> {
  const [w] = await db
    .select({ balance: wallets.balance })
    .from(wallets)
    .where(eq(wallets.userId, userId))
    .limit(1);
  if (!w) return (await ensureWallet(userId)).balance;
  return w.balance;
}

/** Atomically debit credits. Throws InsufficientCreditsError when the balance is too low. */
export async function debit(userId: string, amount: number, ref: CreditRef): Promise<number> {
  if (amount <= 0) return getBalance(userId);
  await ensureWallet(userId);
  const balance = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(wallets)
      .set({ balance: sql`${wallets.balance} - ${amount}`, updatedAt: sql`now()` })
      .where(and(eq(wallets.userId, userId), gte(wallets.balance, amount)))
      .returning({ balance: wallets.balance });
    if (!row) {
      const [w] = await tx
        .select({ balance: wallets.balance })
        .from(wallets)
        .where(eq(wallets.userId, userId));
      throw new InsufficientCreditsError(amount, w?.balance ?? 0);
    }
    await tx.insert(creditTransactions).values({
      id: newId("txn"),
      userId,
      delta: -amount,
      balanceAfter: row.balance,
      reason: ref.reason,
      refType: ref.refType,
      refId: ref.refId,
      note: ref.note,
    });
    return row.balance;
  });
  publish({ type: "credits.updated", userId, data: { balance } });
  return balance;
}

/** Add credits (purchase, refund, grant). Returns the new balance. */
export async function credit(userId: string, amount: number, ref: CreditRef): Promise<number> {
  if (amount <= 0) return getBalance(userId);
  await ensureWallet(userId);
  const balance = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(wallets)
      .set({ balance: sql`${wallets.balance} + ${amount}`, updatedAt: sql`now()` })
      .where(eq(wallets.userId, userId))
      .returning({ balance: wallets.balance });
    await tx.insert(creditTransactions).values({
      id: newId("txn"),
      userId,
      delta: amount,
      balanceAfter: row!.balance,
      reason: ref.reason,
      refType: ref.refType,
      refId: ref.refId,
      note: ref.note,
    });
    return row!.balance;
  });
  publish({ type: "credits.updated", userId, data: { balance } });
  return balance;
}

/**
 * Refund what was debited for a reference (e.g. a failed generation), at most once.
 * Looks up debits for refType/refId and credits back the net amount still outstanding.
 */
export async function refundRef(userId: string, refType: string, refId: string, note?: string): Promise<number> {
  const txs = await db
    .select({ delta: creditTransactions.delta })
    .from(creditTransactions)
    .where(
      and(
        eq(creditTransactions.userId, userId),
        eq(creditTransactions.refType, refType),
        eq(creditTransactions.refId, refId),
      ),
    );
  const net = txs.reduce((s, t) => s + t.delta, 0);
  if (net >= 0) return getBalance(userId);
  return credit(userId, -net, { reason: "refund", refType, refId, note: note ?? "Refund" });
}
