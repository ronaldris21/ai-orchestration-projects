import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Provider, ProviderError } from "../provider";
import { stripeProvider } from "./stripe";
import { stripeHttp } from "./stripe-http";

const CANARY = "canary7f3a";
const SETTINGS = {
  provider: "stripe" as const,
  key: ["sk", "test", CANARY].join("_"),
  webhookSecret: ["whsec", CANARY].join("_"),
  prices: { team_monthly: ["price_month2", "price_month1"], team_yearly: ["price_year"] },
  live: false,
};
const T = 1_900_000_000;
const MONTH = 2_592_000;
const day = (seconds: number) => new Date(seconds * 1000);

type Answer = { status?: number; body: unknown };
/** The provider over a `fetch` that gives these answers in turn. `sent` has each request as [method, address, body]. */
function setup(answers: Answer[], live = false) {
  const sent: [string, string, Record<string, string>][] = [];
  const headers: Record<string, string>[] = [];
  const fetchFn: typeof fetch = async (url, init) => {
    sent.push([String(init?.method), String(url).replace("https://api.stripe.com", ""), Object.fromEntries(new URLSearchParams(init?.body?.toString()))]);
    headers.push(init?.headers as Record<string, string>);
    const next = answers.shift();
    if (!next) throw new Error("a request too many");
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  };
  return { stripe: stripeProvider({ ...SETTINGS, live }, stripeHttp({ key: SETTINGS.key, fetchFn })), sent, headers };
}
const code = (run: Promise<unknown>) =>
  run.then(
    () => "no error",
    (e: unknown) => (e instanceof ProviderError ? e.code : e),
  );

// The documented examples of 2026-12-16.endive, without the fields we don't read and with made-up ids.
const price = (o: object = {}) => ({
  id: "price_month2",
  object: "price",
  billing_scheme: "per_unit",
  currency: "usd",
  livemode: false,
  recurring: { interval: "month", interval_count: 1, trial_period_days: null, usage_type: "licensed" },
  unit_amount: 500,
  ...o,
});
const item = (o: object = {}) => ({ id: "si_1a", object: "subscription_item", current_period_start: T, current_period_end: T + MONTH, price: price(), quantity: 3, ...o });
const subscription = (o: object = {}, items: unknown[] = [item()]) => ({
  id: "sub_1a",
  object: "subscription",
  cancel_at: null,
  cancel_at_period_end: false,
  created: T,
  customer: "cus_1a",
  ended_at: null,
  items: { object: "list", data: items, has_more: false },
  livemode: false,
  metadata: { reference: "ref-1" },
  pause_collection: null,
  status: "active",
  trial_end: null,
  ...o,
});
const OURS = {
  externalId: "sub_1a",
  customerId: "cus_1a",
  priceId: "price_month2",
  reference: "ref-1",
  status: "active",
  seats: 3,
  unitAmountMinor: 500,
  currency: "USD",
  interval: "month",
  trialEnd: null,
  periodEnd: day(T + MONTH),
  cancelAt: null,
  endedAt: null,
  createdAt: day(T),
};
const read = async (body: unknown, live = false) => setup([{ body }], live).stripe.getSubscription("sub_1a");

const CHECKOUT = {
  reference: "ref-1",
  priceId: "price_month2",
  seats: 3,
  trialDays: 14,
  email: `${CANARY}@example.test`,
  expiresAt: new Date((T + 3600) * 1000 + 789),
  successUrl: "https://app.example.test/plan?from=checkout",
  cancelUrl: "https://app.example.test/plan",
};
const SESSION = { id: "cs_test_1a", object: "checkout.session", livemode: false, url: "https://checkout.stripe.com/c/pay/cs_test_1a#x" };
const PORTAL = { id: "bps_1a", object: "billing_portal.session", livemode: false, url: "https://billing.stripe.com/p/session?secret=x" };

afterEach(() => vi.restoreAllMocks());

describe("prices", () => {
  const { stripe } = setup([]);

  it("sells the first id of a key and still knows the old ones", () => {
    expect([stripe.priceId("team_monthly"), stripe.priceId("team_yearly"), stripe.priceId("gone"), stripe.priceId("constructor")]).toEqual(["price_month2", "price_year", null, null]);
    expect([stripe.priceKey("price_month1"), stripe.priceKey("price_month2"), stripe.priceKey("price_x"), stripe.priceKey("constructor")]).toEqual(["team_monthly", "team_monthly", null, null]);
  });

  it("we are the seller", () => {
    expect([stripe.id, stripe.sellerOfRecord]).toEqual(["stripe", "us"]);
  });
});

describe("startCheckout", () => {
  it("asks for a hosted page, with our reference on the page and on the subscription, and as the key against a second one", async () => {
    const { stripe, sent, headers } = setup([{ body: SESSION }]);
    await expect(stripe.startCheckout(CHECKOUT)).resolves.toEqual({ checkoutId: "cs_test_1a", url: SESSION.url });
    expect(sent).toEqual([
      [
        "POST",
        "/v1/checkout/sessions",
        {
          mode: "subscription",
          "line_items[0][price]": "price_month2",
          "line_items[0][quantity]": "3",
          customer_email: `${CANARY}@example.test`,
          client_reference_id: "ref-1",
          "subscription_data[metadata][reference]": "ref-1",
          "subscription_data[trial_period_days]": "14",
          expires_at: String(T + 3600),
          success_url: "https://app.example.test/plan?from=checkout",
          cancel_url: "https://app.example.test/plan",
        },
      ],
    ]);
    expect(headers[0]).toMatchObject({ "Idempotency-Key": "ref-1" });
  });

  it("sends no trial of 0 days, which Stripe refuses", async () => {
    const { stripe, sent } = setup([{ body: SESSION }]);
    await stripe.startCheckout({ ...CHECKOUT, trialDays: 0 });
    expect(Object.keys(sent[0]![2])).not.toContain("subscription_data[trial_period_days]");
  });

  it("takes a long address, as Stripe's are", async () => {
    const url = `${SESSION.url}${"x".repeat(4000)}`;
    await expect(setup([{ body: { ...SESSION, url } }]).stripe.startCheckout(CHECKOUT)).resolves.toMatchObject({ url });
  });

  it.each([
    ["an address without an end", { ...SESSION, url: `${SESSION.url}${"x".repeat(8192)}` }, "bad-answer"],
    ["a page that is closed already", { ...SESSION, url: null }, "bad-answer"],
    ["an address that isn't https", { ...SESSION, url: "javascript:alert(1)" }, "bad-answer"],
    ["another object", { ...SESSION, object: "payment_link" }, "bad-answer"],
    ["no mode", { ...SESSION, livemode: undefined }, "bad-answer"],
    ["the other mode", { ...SESSION, livemode: true }, "wrong-mode"],
  ])("refuses %s", async (_, body, expected) => {
    expect(await code(setup([{ body }]).stripe.startCheckout(CHECKOUT))).toBe(expected);
  });
});

describe("closeCheckout", () => {
  const EXPIRE = ["POST", "/v1/checkout/sessions/cs_test_1a/expire", {}];
  const READ = ["GET", "/v1/checkout/sessions/cs_test_1a", {}];
  const session = (o: object) => ({ id: "cs_test_1a", object: "checkout.session", livemode: false, status: "expired", subscription: null, url: null, ...o });
  const REFUSED = { status: 400, body: { error: { type: "invalid_request_error", message: CANARY } } };
  const close = (answers: Answer[], live = false) => {
    const { stripe, sent, headers } = setup(answers, live);
    return { result: stripe.closeCheckout("cs_test_1a"), sent, headers };
  };

  it("expires an open page", async () => {
    const { result, sent, headers } = close([{ body: session({}) }]);
    await expect(result).resolves.toEqual({ state: "closed" });
    expect(sent).toEqual([EXPIRE]);
    expect(headers[0]).not.toHaveProperty("Idempotency-Key");
  });

  it.each([
    ["expired before", { status: "expired" }, { state: "closed" }],
    ["complete", { status: "complete", subscription: "sub_1a" }, { state: "paid", subscriptionId: "sub_1a" }],
    ["complete, without a subscription yet", { status: "complete" }, { state: "paid", subscriptionId: null }],
  ])("reads what became of a page it can't expire: %s", async (_, o, expected) => {
    const { result, sent } = close([REFUSED, { body: session(o) }]);
    await expect(result).resolves.toEqual(expected);
    expect(sent).toEqual([EXPIRE, READ]);
  });

  it("fails when the page is still open after the refusal: it can be paid", async () => {
    expect(await code(close([REFUSED, { body: session({ status: "open" }) }]).result)).toBe("http-400");
  });

  it.each<[string, Answer[], string]>([
    ["doesn't exist", [{ status: 404, body: { error: { code: "resource_missing" } } }], "http-404"],
    ["is being changed", [{ status: 409, body: {} }], "http-409"],
    ["gets no permission", [{ status: 403, body: {} }], "http-403"],
    ["has the other mode", [{ body: session({ livemode: true }) }], "wrong-mode"],
    ["has the other mode when read", [REFUSED, { body: session({ livemode: true, status: "complete" }) }], "wrong-mode"],
    ["can't be read", [REFUSED, { status: 500, body: {} }], "http-500"],
    ["has a status we don't know", [REFUSED, { body: session({ status: "paused" }) }], "bad-answer"],
    ["is another object", [{ body: session({ object: "payment_link" }) }], "bad-answer"],
  ])("fails for a page that %s, and asks nothing more", async (_, answers, expected) => {
    const { result, sent } = close([...answers]);
    expect(await code(result)).toBe(expected);
    expect(sent).toHaveLength(answers.length);
  });

  it("takes ids of both modes", async () => {
    const live = ["cs", "live", "1a"].join("_");
    const { stripe, sent } = setup([{ body: session({ livemode: true }) }], true);
    await expect(stripe.closeCheckout(live)).resolves.toEqual({ state: "closed" });
    expect(sent[0]![1]).toBe(`/v1/checkout/sessions/${live}/expire`);
  });

  it.each(["", "cs_", "cs_test_", "cs_test_1a/../x", "cs_other_1a", "cs_test_1a?x=1", "cs_test_test_1a"])("asks nothing for an id like %j", async (id) => {
    const { stripe, sent } = setup([]);
    expect(await code(stripe.closeCheckout(id))).toBe("bad-id");
    expect(sent).toEqual([]);
  });
});

describe("openPortal", () => {
  const input = { customerId: "cus_1a", subscriptionId: "sub_1a", returnUrl: "https://app.example.test/plan" };

  it("asks for the customer's page", async () => {
    const { stripe, sent, headers } = setup([{ body: PORTAL }]);
    await expect(stripe.openPortal(input)).resolves.toEqual({ url: PORTAL.url });
    expect(sent).toEqual([["POST", "/v1/billing_portal/sessions", { customer: "cus_1a", return_url: "https://app.example.test/plan" }]]);
    expect(headers[0]).not.toHaveProperty("Idempotency-Key");
  });

  it("refuses the other mode, and a customer that doesn't exist", async () => {
    expect(await code(setup([{ body: { ...PORTAL, livemode: true } }]).stripe.openPortal(input))).toBe("wrong-mode");
    expect(await code(setup([{ status: 404, body: { error: { code: "resource_missing" } } }]).stripe.openPortal(input))).toBe("http-404");
  });
});

describe("getSubscription", () => {
  it("asks for one and translates it", async () => {
    const { stripe, sent } = setup([{ body: subscription() }]);
    await expect(stripe.getSubscription("sub_1a")).resolves.toEqual(OURS);
    expect(sent).toEqual([["GET", "/v1/subscriptions/sub_1a", {}]]);
  });

  it("is null only when Stripe says it doesn't exist", async () => {
    await expect(setup([{ status: 404, body: { error: { code: "resource_missing" } } }]).stripe.getSubscription("sub_1a")).resolves.toBeNull();
    expect(await code(setup([{ status: 404, body: {} }]).stripe.getSubscription("sub_1a"))).toBe("http-404");
  });

  it.each(["", "sub_", "sub_1a/../../v1/customers", "sub_1a?expand[]=customer", "../customers", "sub_1a\n", "sub_1%2e", "1a"])("asks nothing for an id like %j", async (id) => {
    const { stripe, sent } = setup([]);
    expect(await code(stripe.getSubscription(id))).toBe("bad-id");
    expect(sent).toEqual([]);
  });

  it.each([
    ["incomplete", "incomplete"],
    ["incomplete_expired", "canceled"],
    ["trialing", "trialing"],
    ["active", "active"],
    ["past_due", "past_due"],
    ["canceled", "canceled"],
    ["unpaid", "unpaid"],
    ["paused", "paused"],
  ])("status %s is %s", async (status, ours) => {
    expect(await read(subscription({ status }))).toMatchObject({ status: ours });
  });

  it("the end of the period is the item's", async () => {
    // Not in this version any more. If it were read, the day would be wrong.
    expect(await read(subscription({ current_period_end: T + 1 }))).toMatchObject({ periodEnd: day(T + MONTH) });
  });

  it.each([
    ["nothing planned", {}, null],
    ["at the end of the period", { cancel_at_period_end: true }, T + MONTH],
    ["on a day", { cancel_at: T + 99 }, T + 99],
    ["both", { cancel_at: T + 99, cancel_at_period_end: true }, T + 99],
  ])("cancelAt, %s", async (_, o, at) => {
    expect(await read(subscription(o))).toMatchObject({ cancelAt: at === null ? null : day(at) });
  });

  it("knows when it ended and when a trial ends", async () => {
    expect(await read(subscription({ status: "canceled", ended_at: T + 5, trial_end: T + 3 }))).toMatchObject({ endedAt: day(T + 5), trialEnd: day(T + 3) });
  });

  it("S16: pausing the collection of payments doesn't change the status", async () => {
    expect(await read(subscription({ pause_collection: { behavior: "void", resumes_at: null } }))).toMatchObject({ status: "active" });
  });

  it("takes the item with a price of ours, else the first", async () => {
    const other = (id: string, quantity: number) => item({ id, quantity, price: price({ id: `price_${id.slice(3)}` }) });
    expect(await read(subscription({}, [other("si_x", 9), item()]))).toMatchObject({ priceId: "price_month2", seats: 3 });
    expect(await read(subscription({}, [other("si_x", 9), other("si_y", 1)]))).toMatchObject({ priceId: "price_x", seats: 9 });
  });

  it.each([
    ["a yearly price", { recurring: { interval: "year", interval_count: 1, usage_type: "licensed" } }, { interval: "year" }],
    ["every three months", { recurring: { interval: "month", interval_count: 3, usage_type: "licensed" } }, { interval: null }],
    ["every week", { recurring: { interval: "week", interval_count: 1, usage_type: "licensed" } }, { interval: null }],
    ["a tiered price", { unit_amount: null }, { unitAmountMinor: null, currency: "USD" }],
  ])("%s", async (_, o, expected) => {
    expect(await read(subscription({}, [item({ price: price(o) })]))).toMatchObject(expected);
  });

  // Stripe writes them small, and our table takes only three capitals.
  it.each([
    ["usd", "USD"],
    ["eur", "EUR"],
    ["jpy", "JPY"],
  ])("the currency %s becomes %s", async (theirs, ours) => {
    const row = await read(subscription({}, [item({ price: price({ currency: theirs }) })]));
    expect(row?.currency).toBe(ours);
    expect(row?.currency).toMatch(/^[A-Z]{3}$/);
  });

  it("a metered price has no number of seats", async () => {
    const metered = price({ recurring: { interval: "month", interval_count: 1, usage_type: "metered" } });
    expect(await read(subscription({}, [item({ price: metered, quantity: undefined })]))).toMatchObject({ seats: 0 });
    expect(await read(subscription({}, [item({ price: metered, quantity: null })]))).toMatchObject({ seats: 0 });
  });

  it("has no reference when the subscription wasn't started here", async () => {
    expect(await read(subscription({ metadata: {} }))).toMatchObject({ reference: null });
  });

  it.each([
    ["a status we don't know", subscription({ status: CANARY })],
    ["no status", subscription({ status: undefined })],
    ["no item", subscription({}, [])],
    ["no items", subscription({ items: undefined })],
    ["an item without a price", subscription({}, [item({ price: undefined })])],
    ["an item without the end of its period", subscription({}, [item({ current_period_end: undefined })])],
    ["an item without a number of seats", subscription({}, [item({ quantity: undefined })])],
    ["half a seat", subscription({}, [item({ quantity: 1.5 })])],
    ["an amount in words", subscription({}, [item({ price: price({ unit_amount: "500" }) })])],
    ["a currency that is none", subscription({}, [item({ price: price({ currency: CANARY }) })])],
    ["no answer to when it ended", subscription({ ended_at: undefined })],
    ["no answer to when it will end", subscription({ cancel_at: undefined })],
    ["a date in words", subscription({ created: "2030-01-01" })],
    ["a customer that is written out", subscription({ customer: { id: "cus_1a", email: CANARY } })],
    ["no mode", subscription({ livemode: undefined })],
    ["another object", subscription({ object: "subscription_schedule" })],
    ["an id without an end", subscription({ id: `sub_${"1".repeat(252)}` })],
  ])("refuses %s", async (_, body) => {
    expect(await code(read(body))).toBe("bad-answer");
  });

  it("S28: refuses the other mode, both ways", async () => {
    expect(await code(read(subscription({ livemode: true })))).toBe("wrong-mode");
    expect(await code(read(subscription(), true))).toBe("wrong-mode");
    expect(await read(subscription({ livemode: true }), true)).toEqual(OURS);
  });
});

describe("listSubscriptions", () => {
  const list = (data: unknown[], has_more = false) => ({ object: "list", url: "/v1/subscriptions", has_more, data });

  it("goes on after the last one of a page", async () => {
    const { stripe, sent } = setup([{ body: list([subscription({ id: "sub_1" }), subscription({ id: "sub_2" })], true) }, { body: list([subscription({ id: "sub_3" })]) }]);
    const first = await stripe.listSubscriptions(null);
    expect([first.rows.map((r) => r.externalId), first.next]).toEqual([["sub_1", "sub_2"], "sub_2"]);
    const second = await stripe.listSubscriptions(first.next);
    expect([second.rows.map((r) => r.externalId), second.next]).toEqual([["sub_3"], null]);
    expect(sent).toEqual([
      ["GET", "/v1/subscriptions?limit=100", {}],
      ["GET", "/v1/subscriptions?limit=100&starting_after=sub_2", {}],
    ]);
  });

  it("leaves out one that never started, and still goes on after it", async () => {
    const { stripe } = setup([{ body: list([subscription({ id: "sub_1" }), subscription({ id: "sub_2", status: "incomplete_expired" })], true) }]);
    expect(await stripe.listSubscriptions(null)).toMatchObject({ rows: [{ externalId: "sub_1" }], next: "sub_2" });
  });

  it("S22: an empty list is an empty list", async () => {
    await expect(setup([{ body: list([]) }]).stripe.listSubscriptions(null)).resolves.toEqual({ rows: [], next: null });
  });

  it.each([
    ["more to come after nothing", list([], true), "bad-answer"],
    ["no word on whether there is more", { object: "list", data: [] }, "bad-answer"],
    ["one row without the shape", list([subscription(), {}]), "bad-answer"],
    ["one row of the other mode", list([subscription(), subscription({ livemode: true })]), "wrong-mode"],
  ])("refuses %s", async (_, body, expected) => {
    expect(await code(setup([{ body }]).stripe.listSubscriptions(null))).toBe(expected);
  });

  it("a list that is missing is an error, not an empty one", async () => {
    expect(await code(setup([{ status: 404, body: { error: { code: "resource_missing" } } }]).stripe.listSubscriptions(null))).toBe("http-404");
  });
});

describe("setSeats", () => {
  const set = (answers: Answer[]) => setup(answers);

  it.each([
    ["now", "always_invoice"],
    ["next_invoice", "create_prorations"],
  ] as const)("charge %s: an absolute number on the item, and never a price", async (charge, behavior) => {
    const { stripe, sent, headers } = set([{ body: subscription() }, { body: item({ quantity: 5 }) }]);
    await expect(stripe.setSeats("sub_1a", 5, charge)).resolves.toBe("done");
    expect(sent).toEqual([
      ["GET", "/v1/subscriptions/sub_1a", {}],
      ["POST", "/v1/subscription_items/si_1a", { quantity: "5", proration_behavior: behavior, off_session: "true" }],
    ]);
    expect(headers[1]).not.toHaveProperty("Idempotency-Key");
  });

  it("changes our item when there are others", async () => {
    const { stripe, sent } = set([{ body: subscription({}, [item({ id: "si_x", price: price({ id: "price_x" }) }), item()]) }, { body: item({ quantity: 5 }) }]);
    await stripe.setSeats("sub_1a", 5, "now");
    expect(sent[1]?.[1]).toBe("/v1/subscription_items/si_1a");
  });

  it("changes nothing when none of several items is ours", async () => {
    const foreign = (id: string) => item({ id, price: price({ id: "price_x" }) });
    const { stripe, sent } = set([{ body: subscription({}, [foreign("si_x"), foreign("si_y")]) }]);
    expect(await code(stripe.setSeats("sub_1a", 5, "now"))).toBe("bad-answer");
    expect(sent).toHaveLength(1);
  });

  it.each([
    ["another number than the one we asked for", [{ body: subscription() }, { body: item({ quantity: 4 }) }], "bad-answer"],
    ["a price of the other mode", [{ body: subscription() }, { body: item({ quantity: 5, price: price({ livemode: true }) }) }], "wrong-mode"],
    ["a subscription of the other mode", [{ body: subscription({ livemode: true }) }], "wrong-mode"],
    ["a subscription that doesn't exist", [{ status: 404, body: { error: { code: "resource_missing" } } }], "http-404"],
    ["a refusal", [{ body: subscription() }, { status: 400, body: {} }], "http-400"],
  ])("isn't done after %s", async (_, answers, expected) => {
    expect(await code(set(answers).stripe.setSeats("sub_1a", 5, "now"))).toBe(expected);
  });
});

describe("stopRenewal", () => {
  it("asks for the end of the period", async () => {
    const { stripe, sent, headers } = setup([{ body: subscription({ cancel_at_period_end: true }) }]);
    await expect(stripe.stopRenewal("sub_1a")).resolves.toBe("done");
    expect(sent).toEqual([["POST", "/v1/subscriptions/sub_1a", { cancel_at_period_end: "true" }]]);
    expect(headers[0]).not.toHaveProperty("Idempotency-Key");
  });

  it.each([
    ["an answer that still renews", { body: subscription() }, "bad-answer"],
    ["the other mode", { body: subscription({ cancel_at_period_end: true, livemode: true }) }, "wrong-mode"],
    ["a subscription that doesn't exist", { status: 404, body: { error: { code: "resource_missing" } } }, "http-404"],
  ])("isn't done after %s", async (_, answer, expected) => {
    expect(await code(setup([answer]).stripe.stopRenewal("sub_1a"))).toBe(expected);
  });
});

describe("S27: nothing of ours, of a customer or of Stripe's gets out", () => {
  const calls: [string, (p: Provider) => Promise<unknown>][] = [
    ["startCheckout", (p) => p.startCheckout(CHECKOUT)],
    ["closeCheckout", (p) => p.closeCheckout(`cs_test_${CANARY}`)],
    ["openPortal", (p) => p.openPortal({ customerId: `cus_${CANARY}`, subscriptionId: "sub_1a", returnUrl: `https://${CANARY}.example.test` })],
    ["getSubscription", (p) => p.getSubscription(`sub_${CANARY}`)],
    ["listSubscriptions", (p) => p.listSubscriptions(`sub_${CANARY}`)],
    ["setSeats", (p) => p.setSeats(`sub_${CANARY}`, 5, "now")],
    ["stopRenewal", (p) => p.stopRenewal(`sub_${CANARY}`)],
  ];
  const answers: [string, Answer][] = [
    ["an error", { status: 400, body: { error: { code: CANARY, message: `${CANARY}@example.test has the key ${SETTINGS.key}`, param: CANARY } } }],
    ["another shape", { body: { id: CANARY, status: CANARY, livemode: false, customer_email: CANARY } }],
  ];

  it.each(calls.flatMap(([name, run]) => answers.map(([what, answer]) => ({ name, what, run, answer }))))("$name, after $what", async ({ run, answer }) => {
    const written = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level));
    const error = await run(setup([answer]).stripe).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).not.toHaveProperty("cause");
    expect(`${(error as Error).stack} ${JSON.stringify(error)}`).not.toContain(CANARY);
    for (const spy of written) expect(spy).not.toHaveBeenCalled();
  });
});

it("reads events with its own secret and mode", () => {
  const body = new TextEncoder().encode(
    JSON.stringify({ id: "evt_1a", object: "event", created: T, livemode: false, type: "customer.subscription.deleted", data: { object: { id: "sub_1a", object: "subscription" } } }),
  );
  const headers = new Headers({ "Stripe-Signature": `t=${T},v1=${createHmac("sha256", SETTINGS.webhookSecret).update(`${T}.`).update(body).digest("hex")}` });
  expect(setup([]).stripe.readWebhook(body, headers, day(T))).toMatchObject({ eventId: "evt_1a", subscriptionId: "sub_1a" });
  expect(setup([], true).stripe.readWebhook(body, headers, day(T))).toBeNull();
});
