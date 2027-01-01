import { CURRENCIES } from "@/lib/money";
import type { Catalog, Plan, Subscription } from "./types";

/** How long a plan outlives a failed payment. */
export const GRACE_DAYS = 21;
const DAY_MS = 86_400_000;

/** `until` is the day it ends, or for `lapsed` the day it ended. null: we don't know. */
export type Notice = { kind: "trial" | "ends" | "past_due" | "lapsed"; until: Date | null };
export type PlanState<E> = {
  plan: Plan<E>;
  source: "legacy" | "free" | "paid";
  /** The one that pays. On `free`, the newest one that no longer does; an incomplete one never did. */
  subscription: Subscription | null;
  notice: Notice | null;
};

/** The provider may still charge for it. */
export const isLive = (s: Subscription): boolean => s.status !== "canceled" && s.status !== "incomplete";

const graceEnd = (s: Subscription): Date | null => s.pastDueSince && new Date(s.pastDueSince.getTime() + GRACE_DAYS * DAY_MS);

/** A period that has passed doesn't end a plan: the event may be late, and only the provider's word takes a plan away. */
export function paysFor(s: Subscription, now: Date): boolean {
  if (s.status === "past_due") return now <= (graceEnd(s) ?? now);
  return s.status === "trialing" || s.status === "active";
}

function noticeOf(s: Subscription, now: Date): Notice | null {
  if (!paysFor(s, now)) {
    const ends = s.status === "past_due" ? [graceEnd(s)] : [s.cancelAt, s.periodEnd];
    return { kind: "lapsed", until: ends.find((d) => d !== null && d <= now) ?? null };
  }
  if (s.status === "past_due") return { kind: "past_due", until: graceEnd(s) };
  if (s.cancelAt) return { kind: "ends", until: s.cancelAt };
  return s.status === "trialing" ? { kind: "trial", until: s.trialEnd } : null;
}

function planNamed<E>(c: Catalog<E>, key: string): Plan<E> {
  const plan = c.plans.find((p) => p.key === key);
  if (!plan) throw new Error(`The catalog has no plan "${key}".`);
  return plan;
}

/** A price that isn't in the catalog gives the best plan we sell: somebody pays, so it is our list that is wrong. */
function planPaidBy<E>(c: Catalog<E>, s: Subscription): Plan<E> {
  const bought = c.plans.find((p) => p.prices.some((price) => price.key === s.priceKey));
  return bought ?? c.plans.findLast((p) => p.prices.length > 0) ?? planNamed(c, c.legacy);
}

const olderFirst = (a: Subscription, b: Subscription): number => a.createdAt.getTime() - b.createdAt.getTime() || (a.externalId < b.externalId ? -1 : 1);

/** Everything we say about a workspace's plan is decided here. */
export function planState<E>(c: Catalog<E>, w: { createdAt: Date; subscriptions: readonly Subscription[] }, now: Date): PlanState<E> {
  // Written so that a date nobody can read takes nothing away.
  const isNew = c.legacyBefore !== null && w.createdAt >= new Date(c.legacyBefore);
  if (!isNew) return { plan: planNamed(c, c.legacy), source: "legacy", subscription: null, notice: null };

  const byAge = [...w.subscriptions].sort(olderFirst);
  const paying = byAge.filter((s) => paysFor(s, now)).map((s) => ({ s, plan: planPaidBy(c, s) }));
  const rank = (p: Plan<E>) => c.plans.indexOf(p);
  const best = paying.sort((a, b) => rank(b.plan) - rank(a.plan))[0];
  if (best) return { plan: best.plan, source: "paid", subscription: best.s, notice: noticeOf(best.s, now) };

  // An incomplete one never began: it ended nothing, and it must not hide the one that did.
  const last = byAge.findLast((s) => s.status !== "incomplete") ?? null;
  return { plan: planNamed(c, c.free), source: "free", subscription: last, notice: last && noticeOf(last, now) };
}

const repeated = (keys: string[]) => [...new Set(keys.filter((key, i) => keys.indexOf(key) !== i))];

/** What is wrong with a catalog, for the product's own test. */
export function catalogProblems<E>(c: Catalog<E>): string[] {
  const keys = c.plans.map((p) => p.key);
  const prices = c.plans.flatMap((p) => p.prices);
  return [
    ...repeated(keys).map((key) => `plan "${key}" is listed twice`),
    ...repeated(prices.map((p) => p.key)).map((key) => `price "${key}" is listed twice`),
    ...(["free", "legacy"] as const).filter((role) => !keys.includes(c[role])).map((role) => `${role} names "${c[role]}", which is not a plan`),
    ...prices.filter((p) => !CURRENCIES.includes(p.currency)).map((p) => `price "${p.key}" has the unknown currency "${p.currency}"`),
    ...(c.legacyBefore !== null && Number.isNaN(Date.parse(c.legacyBefore)) ? ["legacyBefore is not a date"] : []),
  ];
}
