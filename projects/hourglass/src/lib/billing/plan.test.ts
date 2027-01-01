import { describe, expect, it } from "vitest";
import { catalogProblems, GRACE_DAYS, isLive, paysFor, planState } from "./plan";
import { STATUSES, type Catalog, type Plan, type Price, type Status, type Subscription } from "./types";

const DAY = 86_400_000;
const NOW = new Date("2031-05-20T12:00:00Z");
const daysFromNow = (n: number) => new Date(NOW.getTime() + n * DAY);

const price = (key: string): Price => ({ key, interval: "month", amountMinor: 500, currency: "USD" });
const plan = (key: string, prices: Price[] = []): Plan<number> => ({ key, name: key, text: "", gives: 1, prices, trialDays: 0 });
const SELLING_SINCE = "2031-01-01T00:00:00Z";
const catalog: Catalog<number> = {
  plans: [plan("free"), plan("small", [price("small_monthly")]), plan("big", [price("big_monthly")]), plan("early")],
  free: "free",
  legacy: "early",
  legacyBefore: SELLING_SINCE,
};
const AFTER = new Date(SELLING_SINCE);
const BEFORE = new Date(AFTER.getTime() - 1);

const sub = (over: Partial<Subscription> = {}): Subscription => ({
  provider: "p", externalId: "s1", customerId: "c1", priceKey: "small_monthly", status: "active", seats: 3,
  unitAmountMinor: 500, currency: "USD", interval: "month",
  trialEnd: null, periodEnd: daysFromNow(10), cancelAt: null, endedAt: null, pastDueSince: null, createdAt: daysFromNow(-40), ...over,
});
const stateOf = (subscriptions: Subscription[], createdAt = AFTER, c = catalog) => planState(c, { createdAt, subscriptions }, NOW);
const brief = (subscriptions: Subscription[], createdAt?: Date, c?: Catalog<number>) => {
  const s = stateOf(subscriptions, createdAt, c);
  return { plan: s.plan.key, source: s.source, subscription: s.subscription?.externalId ?? null, notice: s.notice };
};

const PAYS: Record<Status, boolean> = { incomplete: false, trialing: true, active: true, past_due: true, paused: false, unpaid: false, canceled: false };
const LIVE: Record<Status, boolean> = { incomplete: false, trialing: true, active: true, past_due: true, paused: true, unpaid: true, canceled: false };

describe.each(STATUSES)("a subscription that is %s", (status) => {
  const one = sub({ status, pastDueSince: status === "past_due" ? daysFromNow(-1) : null });

  it("pays or not, and is live or not", () => {
    expect(paysFor(one, NOW)).toBe(PAYS[status]);
    expect(isLive(one)).toBe(LIVE[status]);
  });

  it("gives its plan only when it pays, and says that it ended only when it had begun", () => {
    const ended = status === "incomplete" ? { notice: null, subscription: null } : { notice: { kind: "lapsed" }, subscription: one };
    expect(stateOf([one])).toMatchObject(PAYS[status] ? { plan: { key: "small" }, source: "paid" } : { plan: { key: "free" }, source: "free", ...ended });
  });

  it("changes nothing for a workspace from before the date, and is shown while it can be charged", () => {
    expect(brief([one], BEFORE)).toEqual({ plan: "early", source: "legacy", subscription: LIVE[status] ? "s1" : null, notice: null });
  });
});

describe("who keeps everything", () => {
  it("every workspace while there is no date", () => {
    expect(brief([], new Date("2999-01-01"), { ...catalog, legacyBefore: null })).toMatchObject({ plan: "early", source: "legacy" });
  });

  it("only those created before the date once there is one", () => {
    expect(brief([], BEFORE)).toMatchObject({ source: "legacy" });
    expect(brief([], AFTER)).toEqual({ plan: "free", source: "free", subscription: null, notice: null });
  });

  it("every workspace when the date can't be read", () => {
    expect(brief([], AFTER, { ...catalog, legacyBefore: "soon" })).toMatchObject({ source: "legacy" });
  });
});

describe("a workspace from before the date that also has a subscription", () => {
  const sold = { ...catalog, legacy: "small" };

  it("keeps the better of the two plans", () => {
    expect(brief([sub({ priceKey: "big_monthly" })], BEFORE)).toMatchObject({ plan: "early", source: "legacy", subscription: "s1" });
    expect(brief([sub({ priceKey: "big_monthly", cancelAt: daysFromNow(3) })], BEFORE, sold)).toEqual({ plan: "big", source: "paid", subscription: "s1", notice: { kind: "ends", until: daysFromNow(3) } });
    expect(brief([sub({ priceKey: "big_monthly", status: "unpaid" })], BEFORE, sold)).toEqual({ plan: "small", source: "legacy", subscription: "s1", notice: null });
  });

  it("is shown the one that pays, or else the newest that can still be charged", () => {
    const unpaid = sub({ externalId: "unpaid", status: "unpaid", createdAt: daysFromNow(-3) });
    const paused = sub({ externalId: "paused", status: "paused", createdAt: daysFromNow(-2) });
    const ended = sub({ externalId: "ended", status: "canceled", createdAt: daysFromNow(-1) });
    expect(brief([ended, unpaid, sub(), paused], BEFORE)).toMatchObject({ subscription: "s1" });
    expect(brief([ended, paused, unpaid], BEFORE)).toMatchObject({ subscription: "paused" });
  });

  it("is shown it also while there is no date", () => {
    expect(brief([sub()], AFTER, { ...catalog, legacyBefore: null })).toEqual({ plan: "early", source: "legacy", subscription: "s1", notice: null });
  });
});

describe("a failed payment", () => {
  const failed = (days: number) => sub({ status: "past_due", pastDueSince: daysFromNow(-days) });

  it.each([20, 21])("keeps the plan on day %i and says until when", (day) => {
    expect(brief([failed(day)])).toEqual({ plan: "small", source: "paid", subscription: "s1", notice: { kind: "past_due", until: daysFromNow(GRACE_DAYS - day) } });
  });

  it("ends the plan on day 22 and says since when", () => {
    expect(brief([failed(22)])).toEqual({ plan: "free", source: "free", subscription: "s1", notice: { kind: "lapsed", until: daysFromNow(-1) } });
  });

  it("keeps the plan when we don't know since when", () => {
    expect(brief([sub({ status: "past_due" })])).toMatchObject({ source: "paid", notice: { kind: "past_due", until: null } });
  });

  it("is said before a planned end", () => {
    expect(brief([{ ...failed(1), cancelAt: daysFromNow(3) }]).notice?.kind).toBe("past_due");
  });
});

describe("what the notice says", () => {
  it.each([
    ["nothing for a plan that goes on", sub(), null],
    ["nothing when the period has passed: the event may be late", sub({ periodEnd: daysFromNow(-3) }), null],
    ["the end of a trial", sub({ status: "trialing", trialEnd: daysFromNow(5) }), { kind: "trial", until: daysFromNow(5) }],
    ["a planned end", sub({ cancelAt: daysFromNow(9) }), { kind: "ends", until: daysFromNow(9) }],
    ["a planned end before the trial's, because nothing will be charged", sub({ status: "trialing", trialEnd: daysFromNow(5), cancelAt: daysFromNow(5) }), { kind: "ends", until: daysFromNow(5) }],
    ["when a canceled plan ended, before its period did", sub({ status: "canceled", endedAt: daysFromNow(-2), periodEnd: daysFromNow(18) }), { kind: "lapsed", until: daysFromNow(-2) }],
    ["the same day once the period is over too", sub({ status: "canceled", endedAt: daysFromNow(-22), periodEnd: daysFromNow(-2) }), { kind: "lapsed", until: daysFromNow(-22) }],
    ["the period's end when the provider names no day", sub({ status: "canceled", periodEnd: daysFromNow(-2) }), { kind: "lapsed", until: daysFromNow(-2) }],
    ["no day when the provider names one still to come", sub({ status: "canceled", endedAt: daysFromNow(1), periodEnd: daysFromNow(-2) }), { kind: "lapsed", until: null }],
    ["no day when that is still to come", sub({ status: "canceled", periodEnd: daysFromNow(9) }), { kind: "lapsed", until: null }],
  ])("%s", (_, one, notice) => {
    expect(stateOf([one]).notice).toEqual(notice);
  });
});

describe("several subscriptions", () => {
  const both = (a: Partial<Subscription>, b: Partial<Subscription>) => {
    const list = [sub({ externalId: "a", ...a }), sub({ externalId: "b", ...b })];
    const there = brief(list);
    expect(brief([...list].reverse())).toEqual(there);
    return there;
  };

  it("the better plan counts", () => {
    expect(both({}, { priceKey: "big_monthly", createdAt: daysFromNow(-1) })).toMatchObject({ plan: "big", subscription: "b" });
  });

  it("one that pays counts before a better one that doesn't", () => {
    expect(both({}, { priceKey: "big_monthly", status: "unpaid" })).toMatchObject({ plan: "small", source: "paid", subscription: "a", notice: null });
  });

  it("then the older one, then the lower id", () => {
    expect(both({}, { createdAt: daysFromNow(-50) })).toMatchObject({ subscription: "b" });
    expect(both({}, {})).toMatchObject({ subscription: "a" });
  });

  it("with none that pays, the one that ended last explains why", () => {
    const early = { status: "canceled", endedAt: daysFromNow(-30), createdAt: daysFromNow(-35) } as const;
    expect(both({ status: "canceled", endedAt: daysFromNow(-5) }, early)).toMatchObject({ subscription: "a", notice: { until: daysFromNow(-5) } });
  });

  it("and one that still exists comes before one that ended", () => {
    expect(both({ status: "canceled" }, { status: "unpaid", createdAt: daysFromNow(-1) })).toMatchObject({ plan: "free", subscription: "b", notice: { kind: "lapsed" } });
  });

  it("a first payment that fails doesn't hide the plan that ended, or its date", () => {
    const ended = { status: "canceled", endedAt: daysFromNow(-9), periodEnd: daysFromNow(20) } as const;
    expect(both(ended, { status: "incomplete", createdAt: daysFromNow(-1) })).toEqual({ plan: "free", source: "free", subscription: "a", notice: { kind: "lapsed", until: daysFromNow(-9) } });
  });
});

describe("a price we don't know", () => {
  it.each([null, "no_longer_listed"])("gives the best plan we sell: %s", (priceKey) => {
    expect(brief([sub({ priceKey })])).toMatchObject({ plan: "big", source: "paid" });
  });

  it("gives nothing when nobody pays it", () => {
    expect(brief([sub({ priceKey: null, status: "unpaid" })])).toMatchObject({ plan: "free" });
  });
});

describe("catalogProblems", () => {
  it("finds nothing in a good catalog", () => {
    expect(catalogProblems(catalog)).toEqual([]);
    expect(catalogProblems({ ...catalog, legacyBefore: null })).toEqual([]);
  });

  it.each<[string, Partial<Catalog<number>>, RegExp]>([
    ["a plan listed twice", { plans: [...catalog.plans, plan("free")] }, /plan.*free/],
    ["a price listed twice", { plans: [...catalog.plans, plan("more", [price("small_monthly")])] }, /price.*small_monthly/],
    ["no free plan", { free: "nope" }, /free.*nope/],
    ["no legacy plan", { legacy: "nope" }, /legacy.*nope/],
    ["a currency nobody uses", { plans: [...catalog.plans, plan("more", [{ ...price("more_monthly"), currency: "usd" }])] }, /more_monthly.*usd/],
    ["half a cent", { plans: [...catalog.plans, plan("more", [{ ...price("more_monthly"), amountMinor: 5.5 }])] }, /more_monthly.*amount/],
    ["an amount below zero", { plans: [...catalog.plans, plan("more", [{ ...price("more_monthly"), amountMinor: -500 }])] }, /more_monthly.*amount/],
    ["a date that can't be read", { legacyBefore: "soon" }, /legacyBefore/],
  ])("%s", (_, over, problem) => {
    expect(catalogProblems({ ...catalog, ...over })).toEqual([expect.stringMatching(problem)]);
  });
});
