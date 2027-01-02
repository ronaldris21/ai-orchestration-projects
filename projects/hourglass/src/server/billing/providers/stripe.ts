import "server-only";
import { z } from "zod";
import { STATUSES } from "@/lib/billing/types";
import { type ClosedCheckout, type Provider, ProviderError, type ProviderSubscription } from "../provider";
import type { BillingSettings } from "../settings";
import { stripeHttp, type StripeCall } from "./stripe-http";
import { readStripeWebhook } from "./stripe-webhook";

// The shapes of API version 2026-12-16.endive, as documented: a field that can be null is there and null.
const seconds = z.int().nonnegative();
const id = z.string().min(1).max(255);
const PRICE = z.object({
  id,
  currency: z.string().max(3).regex(/^[a-z]{3}$/),
  /** null: tiers, or a part of a cent. */
  unit_amount: z.int().nonnegative().nullable(),
  recurring: z.object({ interval: z.enum(["day", "week", "month", "year"]), interval_count: z.int().positive(), usage_type: z.enum(["licensed", "metered"]) }),
});
const ITEM = z
  .object({ id, current_period_end: seconds, quantity: z.int().nonnegative().nullish(), price: PRICE })
  // Only a metered price has no number of seats.
  .refine((i) => typeof i.quantity === "number" || i.price.recurring.usage_type === "metered");
const SUBSCRIPTION = z.object({
  object: z.literal("subscription"),
  id,
  livemode: z.boolean(),
  customer: id,
  status: z.enum([...STATUSES, "incomplete_expired"]),
  created: seconds,
  trial_end: seconds.nullable(),
  cancel_at: seconds.nullable(),
  cancel_at_period_end: z.boolean(),
  ended_at: seconds.nullable(),
  metadata: z.record(z.string().max(40), z.string().max(500)),
  items: z.object({ data: z.tuple([ITEM], ITEM) }),
});
const LIST = z.object({ object: z.literal("list"), has_more: z.boolean(), data: z.array(SUBSCRIPTION) });
const CHANGED_ITEM = z.object({ object: z.literal("subscription_item"), quantity: z.int(), price: z.object({ livemode: z.boolean() }) });
const page = <T extends string>(object: T) => z.object({ object: z.literal(object), id, livemode: z.boolean(), url: z.url({ protocol: /^https$/ }).max(8192) });
const CHECKOUT_PAGE = page("checkout.session");
/** `complete`: finished, perhaps with the payment still being processed. */
const CHECKOUT_STATE = z.object({
  object: z.literal("checkout.session"),
  livemode: z.boolean(),
  status: z.enum(["open", "complete", "expired"]),
  subscription: id.nullable(),
});
const PORTAL_PAGE = page("billing_portal.session");

type Raw = z.infer<typeof SUBSCRIPTION>;
type Item = z.infer<typeof ITEM>;

const date = (at: number | null) => (at === null ? null : new Date(at * 1000));

/**
 * Ids come from events and from our tables. One that doesn't look like an id never becomes a part of an address. A
 * checkout's also names its mode: `cs_test_…`.
 */
function path(folder: string, id: string): string {
  if (!/^[a-z]+_((test|live)_)?[A-Za-z0-9]+$/.test(id)) throw new ProviderError("bad-id");
  return `/v1/${folder}/${id}`;
}

/** For the answers where "it doesn't exist" is a failure. */
function found<T>(answer: T | null): T {
  if (answer === null) throw new ProviderError("http-404");
  return answer;
}

function intervalOf({ interval, interval_count }: Item["price"]["recurring"]): "month" | "year" | null {
  return interval_count === 1 && (interval === "month" || interval === "year") ? interval : null;
}

/** `cancel_at` is the day. Without it, `cancel_at_period_end` says that it is the period's end. */
function cancelAtOf(raw: Raw, item: Item): Date | null {
  return date(raw.cancel_at ?? (raw.cancel_at_period_end ? item.current_period_end : null));
}

function translate(raw: Raw, item: Item): ProviderSubscription {
  return {
    externalId: raw.id,
    customerId: raw.customer,
    priceId: item.price.id,
    reference: raw.metadata.reference ?? null,
    status: raw.status === "incomplete_expired" ? "canceled" : raw.status,
    seats: item.quantity ?? 0,
    unitAmountMinor: item.price.unit_amount,
    currency: item.price.currency.toUpperCase(),
    interval: intervalOf(item.price.recurring),
    trialEnd: date(raw.trial_end),
    periodEnd: date(item.current_period_end),
    cancelAt: cancelAtOf(raw, item),
    endedAt: date(raw.ended_at),
    createdAt: new Date(raw.created * 1000),
  };
}

/** The adapter for Stripe. Each answer is checked against the mode of the settings before anything in it is used. */
export function stripeProvider(s: Extract<BillingSettings, { provider: "stripe" }>, call: StripeCall = stripeHttp(s)): Provider {
  const sold = new Map(Object.entries(s.prices).map(([key, ids]) => [key, ids[0]]));
  const keys = new Map(Object.entries(s.prices).flatMap(([key, ids]) => ids.map((id) => [id, key] as const)));

  function inMode<T extends { livemode: boolean }>(answer: T): T {
    if (answer.livemode !== s.live) throw new ProviderError("wrong-mode");
    return answer;
  }
  const ourItem = (raw: Raw) => raw.items.data.find((i) => keys.has(i.price.id));
  const toOurs = (raw: Raw) => translate(inMode(raw), ourItem(raw) ?? raw.items.data[0]);
  const read = (id: string) => call("GET", path("subscriptions", id), { answer: SUBSCRIPTION });

  const CHECKOUTS = "checkout/sessions";

  /** Only an open page can be expired. For any other Stripe gives an error, and the page itself says what became of it. */
  async function expire(id: string): Promise<z.infer<typeof CHECKOUT_STATE>> {
    try {
      return inMode(found(await call("POST", `${path(CHECKOUTS, id)}/expire`, { answer: CHECKOUT_STATE })));
    } catch (e) {
      if (!(e instanceof ProviderError) || e.code !== "http-400") throw e;
      return inMode(found(await call("GET", path(CHECKOUTS, id), { answer: CHECKOUT_STATE })));
    }
  }

  return {
    id: "stripe",
    sellerOfRecord: "us",
    priceId: (key) => sold.get(key) ?? null,
    priceKey: (id) => keys.get(id) ?? null,

    async startCheckout(i) {
      const answer = await call("POST", "/v1/checkout/sessions", {
        params: {
          mode: "subscription",
          "line_items[0][price]": i.priceId,
          "line_items[0][quantity]": String(i.seats),
          customer_email: i.email,
          client_reference_id: i.reference,
          "subscription_data[metadata][reference]": i.reference,
          ...(i.trialDays > 0 && { "subscription_data[trial_period_days]": String(i.trialDays) }),
          expires_at: String(Math.floor(i.expiresAt.getTime() / 1000)),
          success_url: i.successUrl,
          cancel_url: i.cancelUrl,
        },
        answer: CHECKOUT_PAGE,
        idempotencyKey: i.reference,
      });
      const { id, url } = inMode(found(answer));
      return { checkoutId: id, url };
    },

    async closeCheckout(id): Promise<ClosedCheckout> {
      const { status, subscription } = await expire(id);
      if (status === "open") throw new ProviderError("http-400");
      return status === "expired" ? { state: "closed" } : { state: "paid", subscriptionId: subscription };
    },

    async openPortal(i) {
      const answer = await call("POST", "/v1/billing_portal/sessions", { params: { customer: i.customerId, return_url: i.returnUrl }, answer: PORTAL_PAGE });
      return { url: inMode(found(answer)).url };
    },

    async getSubscription(id) {
      const raw = await read(id);
      return raw && toOurs(raw);
    },

    // Without `status` Stripe leaves the canceled ones out. Those that never started may still be there.
    async listSubscriptions(cursor) {
      const { data, has_more } = found(await call("GET", "/v1/subscriptions", { params: { limit: "100", ...(cursor && { starting_after: cursor }) }, answer: LIST }));
      const next = has_more ? data.at(-1)?.id : null;
      if (next === undefined) throw new ProviderError("bad-answer");
      return { rows: data.map(toOurs).filter((row) => row.status !== "canceled"), next };
    },

    // No idempotency key: the number is absolute, and Stripe would repeat a stored failure for a day.
    // Never a price either: a price without a number of seats sets that back to 1.
    async setSeats(id, seats, charge) {
      const raw = inMode(found(await read(id)));
      const item = ourItem(raw) ?? (raw.items.data.length === 1 ? raw.items.data[0] : null);
      if (!item) throw new ProviderError("bad-answer");
      const params = {
        quantity: String(seats),
        proration_behavior: charge === "now" ? "always_invoice" : "create_prorations",
        // A job asks, and nobody is there to confirm a payment. Without this Stripe takes the customer as present.
        off_session: "true",
      };
      const changed = found(await call("POST", path("subscription_items", item.id), { params, answer: CHANGED_ITEM }));
      inMode(changed.price);
      if (changed.quantity !== seats) throw new ProviderError("bad-answer");
      return "done";
    },

    async stopRenewal(id) {
      const raw = found(await call("POST", path("subscriptions", id), { params: { cancel_at_period_end: "true" }, answer: SUBSCRIPTION }));
      if (toOurs(raw).cancelAt === null) throw new ProviderError("bad-answer");
      return "done";
    },

    readWebhook: (body, headers, now) => readStripeWebhook(body, headers, now, s),
  };
}
