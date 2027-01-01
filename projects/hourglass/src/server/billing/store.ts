import "server-only";
import { and, eq, isNull, lt, sql, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { billingSubscriptions } from "@/db/schema/billing";
import type { Subscription } from "@/lib/billing/types";
import type { ProviderSubscription } from "./provider";

/** A database or a transaction, whatever its schema. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BillingDb = Pick<PgDatabase<PgQueryResultHKT, any, any>, "select" | "insert" | "update" | "delete" | "execute" | "transaction">;

/**
 * The number of a question to the provider. Take it before asking: then the answer with the highest number has seen
 * every change that an earlier one has.
 */
export async function takeTicket(db: BillingDb): Promise<bigint> {
  const [row] = await db.select({ ticket: sql<string>`nextval('billing_sync_seq')` }).from(sql`(values (1)) as one`);
  if (!row) throw new Error("the ticket sequence gave no number");
  return BigInt(row.ticket);
}

type Saved = { provider: string; ticket: bigint; workspaceId: string | null; priceKey: string | null; sub: ProviderSubscription };

/** Everything the provider may change. The workspace is not in it: a subscription never moves to another one. */
function answer(i: Saved) {
  const { sub } = i;
  return {
    customerId: sub.customerId,
    priceKey: i.priceKey,
    status: sub.status,
    seats: sub.seats,
    unitAmountMinor: sub.unitAmountMinor,
    currency: sub.currency,
    interval: sub.interval,
    trialEnd: sub.trialEnd,
    periodEnd: sub.periodEnd,
    cancelAt: sub.cancelAt,
    endedAt: sub.endedAt,
    syncedSeq: i.ticket,
    syncedAt: sql`now()`,
  };
}

const pastDueSince = (i: Saved, before: SQL): SQL | null => (i.sub.status === "past_due" ? sql`coalesce(${before}, now())` : null);

/**
 * Keeps the provider's answer. `stale`: a later question was answered first, or there is no row it may write.
 * `workspaceId` counts only for a subscription we don't have yet. With null, only a row that has lost its workspace is updated.
 */
export async function saveSubscription(db: BillingDb, i: Saved): Promise<"saved" | "stale"> {
  const t = billingSubscriptions;
  const newer = lt(t.syncedSeq, i.ticket);
  const set = { ...answer(i), pastDueSince: pastDueSince(i, sql`${t.pastDueSince}`) };
  const rows =
    i.workspaceId === null
      ? await db
          .update(t)
          .set(set)
          .where(and(eq(t.provider, i.provider), eq(t.externalId, i.sub.externalId), isNull(t.workspaceId), newer))
          .returning({ id: t.externalId })
      : await db
          .insert(t)
          .values({ ...answer(i), pastDueSince: pastDueSince(i, sql`null`), provider: i.provider, externalId: i.sub.externalId, workspaceId: i.workspaceId, createdAt: i.sub.createdAt })
          .onConflictDoUpdate({ target: [t.provider, t.externalId], set, setWhere: newer })
          .returning({ id: t.externalId });
  return rows.length > 0 ? "saved" : "stale";
}

/** Of every status and provider. */
export async function subscriptionsOf(db: BillingDb, workspaceId: string): Promise<Subscription[]> {
  const t = billingSubscriptions;
  return db
    .select({
      provider: t.provider,
      externalId: t.externalId,
      customerId: t.customerId,
      priceKey: t.priceKey,
      status: t.status,
      seats: t.seats,
      unitAmountMinor: t.unitAmountMinor,
      currency: t.currency,
      interval: t.interval,
      trialEnd: t.trialEnd,
      periodEnd: t.periodEnd,
      cancelAt: t.cancelAt,
      endedAt: t.endedAt,
      pastDueSince: t.pastDueSince,
      createdAt: t.createdAt,
    })
    .from(t)
    .where(eq(t.workspaceId, workspaceId));
}
