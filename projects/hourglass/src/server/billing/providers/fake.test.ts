import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { ProviderError } from "../provider";
import type { BillingDb } from "../store";
import { fakeAt, fakeProvider, fakeSecret, type FakeSubscription } from "./fake";

const SECRET = ["made", "up", "for", "these", "tests"].join("-");
const NOW = new Date("2031-05-01T12:00:00Z");
const T = NOW.getTime() / 1000;

const untouched = new Proxy({} as BillingDb, {
  get: (_, name) => {
    throw new Error(`the database was used: ${String(name)}`);
  },
});
const provider = fakeProvider({ db: untouched, secret: SECRET, origin: "http://localhost:3000", now: () => NOW, prices: [], deliver: async () => {} });

const BODY = '{"id":"evt_1","type":"subscription.updated","at":"2031-05-01T12:00:00.000Z","subscription":"fsub_1"}';
const EVENT = { eventId: "evt_1", type: "subscription.updated", occurredAt: NOW, subscriptionId: "fsub_1" };
const signed = (body: string, t = T, secret = SECRET) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
function read(header: string | null, body = BODY) {
  return provider.readWebhook(new TextEncoder().encode(body), new Headers(header === null ? {} : { "billing-test-signature": header }), NOW);
}

describe("an event of the test provider", () => {
  it("is read when it is signed with the process's secret", () => {
    expect(read(signed(BODY))).toEqual(EVENT);
  });

  it("is read up to 300 seconds from its time, either way", () => {
    expect(read(signed(BODY, T - 300))).toEqual(EVENT);
    expect(read(signed(BODY, T + 300))).toEqual(EVENT);
  });

  it.each<[string, string | null, string?]>([
    ["no signature", null],
    ["an empty one", ""],
    ["one that is no signature", "t=1,v1=zz"],
    ["a short one", `t=${T},v1=ab`],
    ["another secret", signed(BODY, T, "another-secret")],
    ["a changed byte", signed(BODY), BODY.replace("fsub_1", "fsub_2")],
    ["another time than the signed one", signed(BODY).replace(`t=${T}`, `t=${T + 1}`)],
    ["301 seconds old", signed(BODY, T - 301)],
    ["301 seconds ahead", signed(BODY, T + 301)],
  ])("is refused with %s", (_, header, body) => {
    expect(read(header, body)).toBeNull();
  });

  it.each([
    ["no JSON", "not json"],
    ["another shape", '{"id":"evt_1"}'],
  ])("signed, but with %s, is an error and not unsigned", (_, body) => {
    expect(() => read(signed(body), body)).toThrow(new ProviderError("bad-answer"));
  });

  it("is signed with a secret that is random, one for the process, also when the file is loaded twice", async () => {
    const first = fakeSecret();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(fakeSecret()).toBe(first);
    vi.resetModules();
    const again = await import("./fake");
    expect(again.fakeSecret).not.toBe(fakeSecret);
    expect(again.fakeSecret()).toBe(first);
  });
});

const subscription = (over: Partial<FakeSubscription> = {}): FakeSubscription => ({
  id: "fsub_1", reference: "r", customerId: "fcus_1", priceId: "team_monthly", seats: 2, status: "active", unitAmountMinor: 500, currency: "USD", interval: "month",
  trialEnd: null, periodEnd: new Date("2031-06-01T12:00:00Z"), cancelAt: null, endedAt: null, createdAt: NOW, returnUrl: null, ...over,
});
const day = (date: string) => new Date(`${date}T12:00:00Z`);

describe("fakeAt: time passes", () => {
  it("changes nothing before a date is reached", () => {
    const s = subscription();
    expect(fakeAt(s, new Date(s.periodEnd.getTime() - 1))).toEqual(s);
  });

  it("ends a trial, and the first period runs from its end", () => {
    const trial = subscription({ status: "trialing", trialEnd: day("2031-05-15"), periodEnd: day("2031-05-15") });
    expect(fakeAt(trial, day("2031-05-15"))).toEqual({ ...trial, status: "active", periodEnd: day("2031-06-15") });
  });

  it.each<[string, "month" | "year", string, string, string]>([
    ["the next month", "month", "2031-06-01", "2031-06-01", "2031-07-01"],
    ["as many months as have passed", "month", "2031-06-01", "2031-09-20", "2031-10-01"],
    ["the last day of a shorter month", "month", "2031-01-31", "2031-02-01", "2031-02-28"],
    ["a leap day", "month", "2032-01-31", "2032-02-01", "2032-02-29"],
    ["the next year", "year", "2031-06-01", "2031-07-01", "2032-06-01"],
  ])("moves the period on: %s", (_, interval, periodEnd, now, next) => {
    expect(fakeAt(subscription({ interval, periodEnd: day(periodEnd) }), day(now)).periodEnd).toEqual(day(next));
  });

  it("keeps a late payment late", () => {
    expect(fakeAt(subscription({ status: "past_due" }), day("2031-06-02"))).toMatchObject({ status: "past_due", periodEnd: day("2031-07-01") });
  });

  it.each(["active", "past_due", "trialing"] as const)("ends a %s one at the day that was asked for", (status) => {
    const s = subscription({ status, cancelAt: day("2031-06-01"), trialEnd: status === "trialing" ? day("2031-06-01") : null });
    expect(fakeAt(s, day("2031-08-01"))).toEqual({ ...s, status: "canceled", endedAt: day("2031-06-01") });
  });

  it("leaves an ended one as it is", () => {
    const s = subscription({ status: "canceled", endedAt: day("2031-05-02") });
    expect(fakeAt(s, day("2032-01-01"))).toEqual(s);
  });
});
