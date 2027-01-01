import "server-only";
import { and, eq } from "drizzle-orm";
import { billingCheckouts, billingSubscriptions } from "@/db/schema/billing";
import { isLive } from "@/lib/billing/plan";
import type { Status } from "@/lib/billing/types";
import { type Provider, ProviderError, type ProviderSubscription } from "./provider";
import { type BillingDb, saveSubscription, takeTicket } from "./store";

/** What may be logged: our words and ids. Never an amount, a customer, an address or the provider's own text. */
export type BillingEvent = {
  evt: "billing_synced" | "billing_retry" | "billing_gave_up" | "billing_unknown_subscription" | "billing_unknown_price" | "billing_unsigned" | "billing_failed" | "billing_attention";
  provider?: string;
  eventId?: string;
  subscriptionId?: string;
  workspaceId?: string | null;
  status?: Status;
  attempts?: number;
  code?: string;
  /** What failed as a whole: a job's name, or `receive`. */
  step?: string;
  count?: number;
  gaveUpLastDay?: number;
  unassignedLastDay?: number;
  oldestDueSeconds?: number | null;
  ms?: number;
};

export type BillingDeps = { db: BillingDb; provider: Provider; now: () => Date; log: (e: BillingEvent) => void };
/** `stale`: a later question was answered first. The last two leave our copy as it is. */
export type SyncResult = "applied" | "stale" | "unknown_subscription" | "not_found";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const codeOf = (e: unknown) => (e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : "");

/** A failure in our words. Of a database error only its five-character code: the message can carry what was written. */
export function failureCode(err: unknown): string {
  if (err instanceof ProviderError) return err.code;
  // drizzle wraps the database's own error.
  const state = [err, err instanceof Error ? err.cause : null].map(codeOf).find((code) => /^(?=.*\d)[0-9A-Z]{5}$/.test(code));
  return state ? `sqlstate-${state}` : "internal";
}

type Owner = { workspaceId: string | null } | { unknown: "no-reference" | "unknown-reference" };

/** A subscription we have stays where it is. A new one belongs to the workspace whose purchase it names. */
async function ownerOf({ db, provider }: BillingDeps, sub: ProviderSubscription): Promise<Owner> {
  const s = billingSubscriptions;
  const [known] = await db.select({ workspaceId: s.workspaceId }).from(s).where(and(eq(s.provider, provider.id), eq(s.externalId, sub.externalId)));
  if (known) return known;
  // The provider keeps whatever it was given, so this can be anything.
  if (!sub.reference || !UUID.test(sub.reference)) return { unknown: "no-reference" };
  const c = billingCheckouts;
  const [checkout] = await db.select({ workspaceId: c.workspaceId }).from(c).where(and(eq(c.provider, provider.id), eq(c.id, sub.reference)));
  return checkout ?? { unknown: "unknown-reference" };
}

/**
 * Asks the provider about one subscription and keeps its answer. The only way our copy changes. Call it without a
 * transaction: the provider takes its time. Throws when the provider or the database fails.
 */
export async function syncSubscription(d: BillingDeps, subscriptionId: string): Promise<SyncResult> {
  const started = performance.now();
  const about = { provider: d.provider.id, subscriptionId };
  const ticket = await takeTicket(d.db); // before the question: store.ts says why
  const sub = await d.provider.getSubscription(subscriptionId);
  if (!sub) {
    // With a wrong key or account the provider says this about every subscription, so it ends nobody's plan.
    d.log({ evt: "billing_unknown_subscription", ...about, code: "not-found" });
    return "not_found";
  }
  const owner = await ownerOf(d, sub);
  if ("unknown" in owner) {
    d.log({ evt: "billing_unknown_subscription", ...about, code: owner.unknown });
    return "unknown_subscription";
  }
  const { workspaceId } = owner;
  const priceKey = sub.priceId === null ? null : d.provider.priceKey(sub.priceId);
  const saved = await saveSubscription(d.db, { provider: d.provider.id, ticket, workspaceId, priceKey, sub });
  if (saved === "stale") return "stale";
  if (priceKey === null && isLive(sub)) d.log({ evt: "billing_unknown_price", ...about, workspaceId });
  d.log({ evt: "billing_synced", ...about, workspaceId, status: sub.status, ms: Math.round(performance.now() - started) });
  return "applied";
}
