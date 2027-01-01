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
  /**
   * The one that pays. Without one: on `free` the last one that did, and on `legacy` one that can still be charged, so
   * that somebody who keeps everything anyway sees it and can cancel it. An incomplete one never began, so it is never here.
   */
  subscription: Subscription | null;
  /** Never on `legacy`: nothing changes there, whatever becomes of the subscription. */
  notice: Notice | null;
};

/** The provider may still charge for it. */
export const isLive = (s: Pick<Subscription, "status">): boolean => s.status !== "canceled" && s.status !== "incomplete";

const graceEnd = (s: Subscription): Date | null => s.pastDueSince && new Date(s.pastDueSince.getTime() + GRACE_DAYS * DAY_MS);

/** A period that has passed doesn't end a plan: the event may be late, and only the provider's word takes a plan away. */
export function paysFor(s: Subscription, now: Date): boolean {
  if (s.status === "past_due") return now <= (graceEnd(s) ?? now);
  return s.status === "trialing" || s.status === "active";
}

/** When one that no longer pays stopped. The period's end stands in for a day the provider doesn't name. null: no day, or not yet. */
function endOf(s: Subscription, now: Date): Date | null {
  const end = s.status === "past_due" ? graceEnd(s) : (s.endedAt ?? s.periodEnd);
  return end && end <= now ? end : null;
}

function noticeOf(s: Subscription | null, now: Date): Notice | null {
  if (!s) return null;
  if (!paysFor(s, now)) return { kind: "lapsed", until: endOf(s, now) };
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

const rank = <E>(c: Catalog<E>, p: Plan<E>): number => c.plans.indexOf(p);
const olderFirst = (a: Subscription, b: Subscription): number => a.createdAt.getTime() - b.createdAt.getTime() || (a.externalId < b.externalId ? -1 : 1);

function bestPaying<E>(c: Catalog<E>, all: readonly Subscription[], now: Date): { s: Subscription; plan: Plan<E> } | undefined {
  const paying = all.filter((s) => paysFor(s, now)).map((s) => ({ s, plan: planPaidBy(c, s) }));
  return paying.sort((a, b) => rank(c, b.plan) - rank(c, a.plan) || olderFirst(a.s, b.s))[0];
}

/** Of those that don't pay: one that still exists, else the one that ended last. */
function lastLapsed(all: readonly Subscription[], now: Date): Subscription | null {
  const end = (s: Subscription) => endOf(s, now)?.getTime() ?? now.getTime();
  const began = all.filter((s) => s.status !== "incomplete");
  return began.sort((a, b) => Number(isLive(a)) - Number(isLive(b)) || end(a) - end(b) || olderFirst(a, b)).at(-1) ?? null;
}

/** Written so that a date nobody can read takes nothing away. */
const choosesAPlan = <E>(c: Catalog<E>, createdAt: Date): boolean => c.legacyBefore !== null && createdAt >= new Date(c.legacyBefore);

/** Everything we say about a workspace's plan is decided here. */
export function planState<E>(c: Catalog<E>, w: { createdAt: Date; subscriptions: readonly Subscription[] }, now: Date): PlanState<E> {
  const isNew = choosesAPlan(c, w.createdAt);
  const without = planNamed(c, isNew ? c.free : c.legacy);
  const best = bestPaying(c, w.subscriptions, now);
  if (best && (isNew || rank(c, best.plan) > rank(c, without))) return { plan: best.plan, source: "paid", subscription: best.s, notice: noticeOf(best.s, now) };

  const last = best?.s ?? lastLapsed(w.subscriptions, now);
  if (isNew) return { plan: without, source: "free", subscription: last, notice: noticeOf(last, now) };
  return { plan: without, source: "legacy", subscription: last && isLive(last) ? last : null, notice: null };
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
    ...prices.filter((p) => !Number.isInteger(p.amountMinor) || p.amountMinor < 0).map((p) => `price "${p.key}" has an amount that is not a whole number from 0 up`),
    ...prices.filter((p) => !CURRENCIES.includes(p.currency)).map((p) => `price "${p.key}" has the unknown currency "${p.currency}"`),
    ...(c.legacyBefore !== null && Number.isNaN(Date.parse(c.legacyBefore)) ? ["legacyBefore is not a date"] : []),
  ];
}
