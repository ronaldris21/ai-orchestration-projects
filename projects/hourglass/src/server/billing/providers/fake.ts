import "server-only";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { billingFakeRecords } from "@/db/schema/billing-fake";
import { type Interval, type Price, STATUSES } from "@/lib/billing/types";
import { type CheckoutInput, type ClosedCheckout, type Provider, ProviderError, type ProviderSubscription, type WebhookEvent } from "../provider";
import type { BillingDb } from "../store";

// The test provider: no money moves. It keeps its own records, and tells the app what happened the way a real one
// does, with a signed event. It never writes the app's copy. For development, tests and previews only.

const HEADER = "billing-test-signature";
const TOLERANCE_SECONDS = 300;
const PAGE = 100;
const DAY_MS = 86_400_000;

const SECRET = Symbol.for("billing.fake.secret");

/** Signs the test provider's events. Random, one for the process, also when a bundler loads this file twice. */
export function fakeSecret(): string {
  const held = globalThis as { [SECRET]?: string };
  return (held[SECRET] ??= randomBytes(32).toString("hex"));
}

const text = z.string().max(255);
const address = z.string().max(8192);
// Our own records and events. A date outside these years is a broken one.
const instant = z.iso.datetime().max(40).refine((s) => s >= "2000" && s < "2200").transform((s) => new Date(s));
const CHECKOUT = z.object({
  reference: text,
  priceId: text,
  seats: z.int().positive(),
  trialDays: z.int().nonnegative(),
  /** Enough to see that another address came with the same reference. */
  emailDigest: text,
  expiresAt: instant,
  successUrl: address,
  cancelUrl: address,
  closed: z.boolean().default(false),
});
const SUBSCRIPTION = z.object({
  reference: text,
  customerId: text,
  priceId: text,
  seats: z.int().nonnegative(),
  status: z.enum(STATUSES),
  unitAmountMinor: z.int().nonnegative(),
  currency: z.string().max(3),
  interval: z.enum(["month", "year"]),
  trialEnd: instant.nullable(),
  periodEnd: instant,
  cancelAt: instant.nullable(),
  endedAt: instant.nullable(),
  createdAt: instant,
  /** Where the portal's way back leads. */
  returnUrl: address.nullable(),
});

export type FakeCheckout = z.infer<typeof CHECKOUT> & { id: string; subscriptionId: string | null };
export type FakeSubscription = z.infer<typeof SUBSCRIPTION> & { id: string };
export type FakeStep = "pay" | "fail" | "end_trial" | "cancel" | "resume" | "end_now";

/** The same day of the next month or year, or that month's last one. */
function periodAfter(from: Date, interval: Interval): Date {
  const to = new Date(from);
  to.setUTCMonth(to.getUTCMonth() + (interval === "year" ? 12 : 1));
  if (to.getUTCDate() !== from.getUTCDate()) to.setUTCDate(0);
  return to;
}

/** Time passes. Trial over: active. Period over: the next one, or canceled when that was asked for. */
export function fakeAt(s: FakeSubscription, now: Date): FakeSubscription {
  if (s.status === "canceled") return s;
  if (s.cancelAt && s.cancelAt <= now) return { ...s, status: "canceled", endedAt: s.cancelAt };
  let { periodEnd } = s;
  while (periodEnd <= now) periodEnd = periodAfter(periodEnd, s.interval);
  const trialOver = s.status === "trialing" && s.trialEnd !== null && s.trialEnd <= now;
  return { ...s, periodEnd, status: trialOver ? "active" : s.status };
}

/** A trial that ends early starts the first period now. A cancellation moves to its end. */
function endTrial(s: FakeSubscription, now: Date): Partial<FakeSubscription> {
  const periodEnd = periodAfter(now, s.interval);
  return { trialEnd: now, periodEnd, cancelAt: s.cancelAt && periodEnd };
}

/** What a step changes. null: it doesn't fit the status. Nothing fits one that has ended. */
const STEPS: Record<FakeStep, (s: FakeSubscription, now: Date) => Partial<FakeSubscription> | null> = {
  pay: (s) => (s.status === "past_due" ? { status: "active" } : null),
  fail: (s, now) => {
    if (s.status === "trialing") return { ...endTrial(s, now), status: "past_due" };
    return s.status === "active" ? { status: "past_due" } : null;
  },
  end_trial: (s, now) => (s.status === "trialing" ? { ...endTrial(s, now), status: "active" } : null),
  cancel: (s) => (s.cancelAt ? null : { cancelAt: s.periodEnd }),
  resume: (s) => (s.cancelAt ? { cancelAt: null } : null),
  end_now: (_, now) => ({ status: "canceled", endedAt: now, cancelAt: null }),
};

/** The ids follow from our reference, so that the same request, or a second payment, finds what is there. */
function idsOf(reference: string) {
  const stem = reference.replaceAll("-", "");
  return { checkout: `fcs_${stem}`, subscription: `fsub_${stem}`, customer: `fcus_${stem}` };
}

const t = billingFakeRecords;
type Kind = "checkout" | "subscription";

/** A record of another shape, a status we don't know included, is refused before anything reads it. */
function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw new ProviderError("bad-answer");
  return result.data;
}

const subscriptionFrom = (row: { id: string; data: unknown }): FakeSubscription => ({ ...parse(SUBSCRIPTION, row.data), id: row.id });
const where = (kind: Kind, id: string) => and(eq(t.id, id), eq(t.kind, kind));

async function dataOf(db: BillingDb, kind: Kind, id: string): Promise<{ data: unknown } | undefined> {
  const [row] = await db.select({ data: t.data }).from(t).where(where(kind, id));
  return row;
}

async function checkoutOf(db: BillingDb, id: string): Promise<z.infer<typeof CHECKOUT> | null> {
  const row = await dataOf(db, "checkout", id);
  return row ? parse(CHECKOUT, row.data) : null;
}

/** False when there is one with this id already. */
async function insert(db: BillingDb, record: { id: string; kind: Kind; data: object; createdAt: Date }): Promise<boolean> {
  const rows = await db.insert(t).values(record).onConflictDoNothing().returning({ id: t.id });
  return rows.length > 0;
}

/**
 * One checkout under its lock, so that it is either paid or closed when both come at once. Look for its subscription only
 * with the lock held.
 */
async function withCheckout<T>(db: BillingDb, id: string, run: (tx: BillingDb, c: z.infer<typeof CHECKOUT>) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ data: t.data }).from(t).where(where("checkout", id)).for("update");
    if (!row) throw new ProviderError("http-404");
    return run(tx, parse(CHECKOUT, row.data));
  });
}

/** Changes one subscription under its lock, so that two changes at once don't lose one. */
async function rewrite(db: BillingDb, id: string, to: (s: FakeSubscription) => FakeSubscription): Promise<FakeSubscription> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ data: t.data }).from(t).where(where("subscription", id)).for("update");
    if (!row) throw new ProviderError("http-404");
    const next = to(subscriptionFrom({ id, data: row.data }));
    await tx.update(t).set({ data: next }).where(where("subscription", id));
    return next;
  });
}

function toProvider(s: FakeSubscription): ProviderSubscription {
  const { customerId, priceId, reference, status, seats, unitAmountMinor, currency, interval, trialEnd, periodEnd, cancelAt, endedAt, createdAt } = s;
  return { externalId: s.id, customerId, priceId, reference, status, seats, unitAmountMinor, currency, interval, trialEnd, periodEnd, cancelAt, endedAt, createdAt };
}

const EVENT = z.object({ id: text, type: text, at: instant, subscription: text });

const hmac = (secret: string, time: string, body: Uint8Array) => createHmac("sha256", secret).update(`${time}.`).update(body).digest();

function isSigned(body: Uint8Array, headers: Headers, now: Date, secret: string): boolean {
  const [, time, signature] = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(headers.get(HEADER) ?? "") ?? [];
  if (time === undefined || signature === undefined) return false;
  const age = Math.floor(now.getTime() / 1000) - Number(time);
  return timingSafeEqual(Buffer.from(signature, "hex"), hmac(secret, time, body)) && Math.abs(age) <= TOLERANCE_SECONDS;
}

function json(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new ProviderError("bad-answer");
  }
}

function readEvent(body: Uint8Array, headers: Headers, now: Date, secret: string): WebhookEvent | null {
  if (!isSigned(body, headers, now, secret)) return null;
  const { id, type, at, subscription } = parse(EVENT, json(body));
  return { eventId: id, type, occurredAt: at, subscriptionId: subscription };
}

export type FakeOptions = {
  db: BillingDb;
  secret: string;
  origin: string;
  now: () => Date;
  /** The catalog's prices: a price's key is its id here. */
  prices: readonly Price[];
  /** Where a signed event goes: the same door as a real provider's. */
  deliver: (body: Uint8Array, headers: Headers) => Promise<unknown>;
};

export type FakeProvider = Provider & {
  /** What the pages of the test provider do. `pay` on a checkout is the purchase. */
  act(id: string, step: FakeStep): Promise<void>;
  checkout(id: string): Promise<FakeCheckout | null>;
  subscription(id: string): Promise<FakeSubscription | null>;
};

const priceAt = (prices: readonly Price[], key: string) => prices.find((p) => p.key === key);

/** What the records of one provider can do. Each change is told to the app after it is stored. */
function records(o: FakeOptions) {
  async function send(type: "created" | "updated" | "deleted", subscription: string): Promise<void> {
    const at = o.now();
    const time = String(Math.floor(at.getTime() / 1000));
    const body = new TextEncoder().encode(JSON.stringify({ id: `evt_${randomUUID()}`, type: `subscription.${type}`, at, subscription }));
    await o.deliver(body, new Headers({ [HEADER]: `t=${time},v1=${hmac(o.secret, time, body).toString("hex")}` }));
  }

  async function subscription(id: string): Promise<FakeSubscription | null> {
    const row = await dataOf(o.db, "subscription", id);
    return row ? fakeAt(subscriptionFrom({ id, data: row.data }), o.now()) : null;
  }

  /** Paying again changes nothing, whether at once or later. */
  async function purchase(checkoutId: string): Promise<void> {
    const made = await withCheckout(o.db, checkoutId, async (tx, bought) => {
      const { subscription } = idsOf(bought.reference);
      if (await dataOf(tx, "subscription", subscription)) return null;
      const now = o.now();
      await insert(tx, { id: subscription, kind: "subscription", data: subscriptionOf(bought, now), createdAt: now });
      return subscription;
    });
    if (made) await send("created", made);
  }

  /** What a payment makes of a checkout. Refused when its page has closed. */
  function subscriptionOf(bought: z.infer<typeof CHECKOUT>, now: Date): Omit<FakeSubscription, "id"> {
    const price = priceAt(o.prices, bought.priceId);
    if (bought.closed || bought.expiresAt <= now || !price) throw new ProviderError("http-400");
    const trialEnd = bought.trialDays > 0 ? new Date(now.getTime() + bought.trialDays * DAY_MS) : null;
    return {
      reference: bought.reference, customerId: idsOf(bought.reference).customer, priceId: bought.priceId, seats: bought.seats,
      status: trialEnd ? "trialing" : "active", unitAmountMinor: price.amountMinor, currency: price.currency, interval: price.interval,
      trialEnd, periodEnd: trialEnd ?? periodAfter(now, price.interval), cancelAt: null, endedAt: null, createdAt: now, returnUrl: null,
    };
  }

  async function close(checkoutId: string): Promise<ClosedCheckout> {
    return withCheckout(o.db, checkoutId, async (tx, c) => {
      const { subscription } = idsOf(c.reference);
      if (await dataOf(tx, "subscription", subscription)) return { state: "paid", subscriptionId: subscription };
      await tx.update(t).set({ data: { ...c, closed: true } }).where(where("checkout", checkoutId));
      return { state: "closed" };
    });
  }

  async function change(id: string, step: (s: FakeSubscription, now: Date) => Partial<FakeSubscription> | null): Promise<void> {
    const now = o.now();
    const next = await rewrite(o.db, id, (stored) => {
      const s = fakeAt(stored, now);
      const patch = s.status === "canceled" ? null : step(s, now);
      if (!patch) throw new ProviderError("http-400");
      return { ...s, ...patch };
    });
    await send(next.status === "canceled" ? "deleted" : "updated", id);
  }

  return { subscription, purchase, close, change };
}

export function fakeProvider(o: FakeOptions): FakeProvider {
  const { subscription, purchase, close, change } = records(o);
  const priceOf = (key: string) => priceAt(o.prices, key);
  const pageAt = (path: string) => new URL(`/billing-test/${path}`, o.origin).href;

  return {
    id: "fake",
    sellerOfRecord: "us",
    priceId: (key) => priceOf(key)?.key ?? null,
    priceKey: (id) => priceOf(id)?.key ?? null,

    async startCheckout(i: CheckoutInput) {
      const { reference, priceId, seats, trialDays, expiresAt, successUrl, cancelUrl } = i;
      if (!priceOf(priceId)) throw new ProviderError("http-400");
      const wanted = { reference, priceId, seats, trialDays, emailDigest: createHash("sha256").update(i.email).digest("hex"), expiresAt, successUrl, cancelUrl };
      const id = idsOf(reference).checkout;
      // As with an idempotency key: the same request gets the same page, and another one under this reference is refused.
      if (!(await insert(o.db, { id, kind: "checkout", data: wanted, createdAt: o.now() }))) {
        const had: Record<string, unknown> = (await checkoutOf(o.db, id)) ?? {};
        if (Object.entries(wanted).some(([name, value]) => JSON.stringify(had[name]) !== JSON.stringify(value))) throw new ProviderError("http-400");
      }
      return { checkoutId: id, url: pageAt(`checkout/${id}`) };
    },

    closeCheckout: close,

    async openPortal({ customerId, subscriptionId, returnUrl }) {
      await rewrite(o.db, subscriptionId, (s) => {
        if (s.customerId !== customerId) throw new ProviderError("http-404");
        return { ...s, returnUrl };
      });
      return { url: pageAt(`portal/${subscriptionId}`) };
    },

    async getSubscription(id) {
      const s = await subscription(id);
      return s && toProvider(s);
    },

    async listSubscriptions(cursor) {
      const after = cursor === null ? undefined : gt(t.id, cursor);
      const rows = await o.db.select({ id: t.id, data: t.data }).from(t).where(and(eq(t.kind, "subscription"), after)).orderBy(asc(t.id)).limit(PAGE + 1);
      const page = rows.slice(0, PAGE);
      const now = o.now();
      const live = page.map((row) => fakeAt(subscriptionFrom(row), now)).filter((s) => s.status !== "canceled");
      return { rows: live.map(toProvider), next: rows.length > PAGE ? (page.at(-1)?.id ?? null) : null };
    },

    async setSeats(id, seats) {
      await change(id, () => ({ seats }));
      return "done";
    },

    async stopRenewal(id) {
      await change(id, (s) => ({ cancelAt: s.cancelAt ?? s.periodEnd }));
      return "done";
    },

    readWebhook: (body, headers, now) => readEvent(body, headers, now, o.secret),

    async act(id, step) {
      const isCheckout = step === "pay" && (await dataOf(o.db, "checkout", id)) !== undefined;
      return isCheckout ? purchase(id) : change(id, STEPS[step]);
    },

    async checkout(id) {
      const found = await checkoutOf(o.db, id);
      if (!found) return null;
      const ids = idsOf(found.reference);
      const paid = await dataOf(o.db, "subscription", ids.subscription);
      return { ...found, id, subscriptionId: paid ? ids.subscription : null };
    },

    subscription,
  };
}
