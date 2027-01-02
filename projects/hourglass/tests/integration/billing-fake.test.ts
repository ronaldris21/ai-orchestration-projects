// CLK-458: the test provider, through the same door as a real one: signed bytes to `receiveWebhook`, then our question
// to it. It never writes our copy. Its own database, because `handleDue` takes any waiting event.
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import {
  beginCheckout, beginPortal, type BillingDeps, type BillingEvent, type FakeStep, fakeProvider, handleDue, receiveWebhook, type Received, syncSubscription,
} from "@/server/billing";
import { createMigratedThrowawayDb, type ThrowawayDb } from "../../scripts/lib/db";

const { billingCheckouts, billingEvents, billingFakeRecords, billingSubscriptions, workspaces } = schema;
const ORIGIN = "http://localhost:3000";
const SECRET = ["made", "up", "for", "these", "tests"].join("-");
const EMAIL = "owner-canary7f3a@example.test";
const DAY = 86_400_000;
const PRICES = [
  { key: "team_monthly", interval: "month", amountMinor: 500, currency: "USD" },
  { key: "team_yearly", interval: "year", amountMinor: 5000, currency: "USD" },
] as const;

let own: ThrowawayDb;
let sql: postgres.Sql;
let db: ReturnType<typeof drizzle<typeof schema>>;
beforeAll(async () => {
  own = await createMigratedThrowawayDb("ci");
  sql = postgres(own.url, { max: 8, onnotice: () => {}, connection: { lock_timeout: 5_000 } });
  db = drizzle(sql, { schema });
});
afterAll(async () => {
  await sql?.end();
  await own?.drop();
});

let clock: Date;
let delivered: Received[];
let log: BillingEvent[];
beforeEach(async () => {
  await db.delete(billingEvents);
  [delivered, log] = [[], []];
  clock = new Date("2031-05-01T12:00:00Z");
});

let provider: ReturnType<typeof fakeProvider>;
beforeAll(() => {
  provider = fakeProvider({
    db, secret: SECRET, origin: ORIGIN, now: () => clock, prices: PRICES,
    deliver: async (body, headers) => void delivered.push(await receiveWebhook(deps(), body, headers)),
  });
});
const deps = (): BillingDeps => ({ db, provider, now: () => clock, log: (e) => void log.push(e) });
const handle = () => handleDue(deps(), { max: 20 });

async function makeWorkspace(): Promise<string> {
  const [row] = await db.insert(workspaces).values({ name: "Acme" }).returning({ id: workspaces.id });
  return row!.id;
}
const after = (ms: number) => new Date(clock.getTime() + ms);
const idIn = (url: string) => url.split("/").at(-1)!;
const press = (workspaceId: string, over: Partial<Parameters<typeof beginCheckout>[1]> = {}) =>
  beginCheckout(deps(), { workspaceId, email: EMAIL, priceKey: "team_monthly", seats: 5, trialDays: 14, origin: ORIGIN, returnPath: "/settings/plan", ...over });
async function checkoutFor(workspaceId: string, over: Partial<Parameters<typeof beginCheckout>[1]> = {}): Promise<string> {
  const result = await press(workspaceId, over);
  if (!result.ok) throw new Error(result.code);
  return idIn(result.url);
}
const copiesOf = (workspaceId: string) => db.select().from(billingSubscriptions).where(eq(billingSubscriptions.workspaceId, workspaceId));
async function copy(id: string) {
  const [row] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.externalId, id));
  return row;
}
/** A workspace that has paid, and our copy of it. */
async function paid(over: Partial<Parameters<typeof beginCheckout>[1]> = {}) {
  const workspaceId = await makeWorkspace();
  const checkoutId = await checkoutFor(workspaceId, over);
  await provider.act(checkoutId, "pay");
  await handle();
  const id = (await provider.checkout(checkoutId))!.subscriptionId!;
  delivered = [];
  return { workspaceId, checkoutId, id };
}
async function step(id: string, name: FakeStep) {
  await provider.act(id, name);
  expect(await handle()).toBe(1);
  return copy(id);
}
const records = (kind: "checkout" | "subscription") => db.select().from(billingFakeRecords).where(eq(billingFakeRecords.kind, kind));

describe("buying at the test provider", () => {
  it("opens a page of our own origin that knows what is being bought, and charges nothing yet", async () => {
    const workspaceId = await makeWorkspace();
    const result = await press(workspaceId);
    expect(result).toEqual({ ok: true, url: expect.stringMatching(/^http:\/\/localhost:3000\/billing-test\/checkout\/fcs_[0-9a-f]{32}$/) });
    const id = idIn((result as { url: string }).url);
    const [row] = await db.select().from(billingCheckouts).where(eq(billingCheckouts.workspaceId, workspaceId));
    expect(row!.externalId).toBe(id);
    expect(await provider.checkout(id)).toEqual({
      id, reference: row!.id, priceId: "team_monthly", seats: 5, trialDays: 14, emailDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
      expiresAt: row!.expiresAt, successUrl: `${ORIGIN}/settings/plan?from=checkout`, cancelUrl: `${ORIGIN}/settings/plan`, closed: false, subscriptionId: null,
    });
    expect(JSON.stringify(await records("checkout"))).not.toContain(EMAIL);
    expect(delivered).toEqual([]);
    expect(await copiesOf(workspaceId)).toEqual([]);
  });

  it("paying delivers one signed event, and our copy follows from the provider's answer", async () => {
    const workspaceId = await makeWorkspace();
    const checkoutId = await checkoutFor(workspaceId);
    await provider.act(checkoutId, "pay");
    expect(delivered).toEqual(["stored"]);
    expect(await copiesOf(workspaceId)).toEqual([]); // the event alone changes nothing
    await handle();
    const id = (await provider.checkout(checkoutId))!.subscriptionId!;
    expect(await copiesOf(workspaceId)).toEqual([
      expect.objectContaining({
        provider: "fake", externalId: id, status: "trialing", priceKey: "team_monthly", seats: 5, unitAmountMinor: 500, currency: "USD", interval: "month",
        trialEnd: after(14 * DAY), periodEnd: after(14 * DAY), cancelAt: null, endedAt: null, pastDueSince: null, createdAt: clock,
      }),
    ]);
  });

  it("without a trial is active at once, for a year with the yearly price", async () => {
    const { id } = await paid({ trialDays: 0, priceKey: "team_yearly" });
    expect(await copy(id)).toMatchObject({ status: "active", trialEnd: null, periodEnd: new Date("2032-05-01T12:00:00Z"), unitAmountMinor: 5000, interval: "year" });
  });

  it("S10: two presses at once make one page, and paying it twice at once makes one subscription and one event", async () => {
    const workspaceId = await makeWorkspace();
    const [first, second] = await Promise.all([press(workspaceId), press(workspaceId)]);
    expect(second).toEqual(first);
    const checkoutId = idIn((first as { url: string }).url);
    const before = (await records("subscription")).length;
    await Promise.all([provider.act(checkoutId, "pay"), provider.act(checkoutId, "pay")]);
    await provider.act(checkoutId, "pay");
    expect((await records("subscription")).length).toBe(before + 1);
    expect(delivered).toEqual(["stored"]);
    await handle();
    expect(await copiesOf(workspaceId)).toHaveLength(1);
  });

  it("S12: is refused while the subscription is live, and open again once it has ended", async () => {
    const { workspaceId, id } = await paid();
    expect(await press(workspaceId)).toEqual({ ok: false, code: "already_subscribed" });
    await step(id, "end_now");
    expect(await press(workspaceId)).toMatchObject({ ok: true });
  });

  it("a page after its hour has closed", async () => {
    const checkoutId = await checkoutFor(await makeWorkspace());
    clock = after(61 * 60_000);
    await expect(provider.act(checkoutId, "pay")).rejects.toMatchObject({ code: "http-400" });
    expect(delivered).toEqual([]);
    expect((await provider.checkout(checkoutId))!.subscriptionId).toBeNull();
  });

  it("the same reference gets the same page, and no other input", async () => {
    const input = {
      reference: crypto.randomUUID(), priceId: "team_monthly", seats: 5, trialDays: 14, email: EMAIL, expiresAt: after(3_600_000),
      successUrl: `${ORIGIN}/a?from=checkout`, cancelUrl: `${ORIGIN}/a`,
    };
    const [first, second] = await Promise.all([provider.startCheckout(input), provider.startCheckout(input)]);
    expect(second).toEqual(first);
    for (const change of [{ email: "new@example.test" }, { seats: 6 }, { priceId: "team_yearly" }, { successUrl: `${ORIGIN}/b` }]) {
      await expect(provider.startCheckout({ ...input, ...change })).rejects.toMatchObject({ code: "http-400" });
    }
    await expect(provider.startCheckout({ ...input, reference: crypto.randomUUID(), priceId: "gold" })).rejects.toMatchObject({ code: "http-400" });
    expect(await provider.checkout(first.checkoutId)).toMatchObject({ seats: 5, priceId: "team_monthly" });
  });

  it("an owner whose address changed gets a new page", async () => {
    const workspaceId = await makeWorkspace();
    const first = await checkoutFor(workspaceId);
    const second = await checkoutFor(workspaceId, { email: "new@example.test" });
    expect(second).not.toBe(first);
    expect((await provider.checkout(second))!.subscriptionId).toBeNull();
    expect(log).toEqual([expect.objectContaining({ evt: "billing_failed", code: "http-400" })]);
  });
});

describe("the steps of the test portal, and our copy after each", () => {
  it("S16: a trial ends, payments fail and succeed, it is cancelled, resumed and ended", async () => {
    const { workspaceId, id } = await paid();
    expect(await step(id, "end_trial")).toMatchObject({ status: "active", trialEnd: clock, periodEnd: new Date("2031-06-01T12:00:00Z") });

    const late = (await step(id, "fail"))!;
    expect(late).toMatchObject({ status: "past_due", pastDueSince: expect.any(Date) });
    expect(await step(id, "pay")).toMatchObject({ status: "active", pastDueSince: null });
    const lateAgain = (await step(id, "fail"))!;
    expect(lateAgain.pastDueSince!.getTime()).toBeGreaterThan(late.pastDueSince!.getTime());
    await step(id, "pay");

    expect(await step(id, "cancel")).toMatchObject({ status: "active", cancelAt: new Date("2031-06-01T12:00:00Z") });
    expect(await step(id, "resume")).toMatchObject({ status: "active", cancelAt: null });
    await step(id, "cancel");
    expect(await step(id, "end_now")).toMatchObject({ status: "canceled", cancelAt: null, endedAt: clock, workspaceId });
    expect(delivered).toEqual(Array.from({ length: 9 }, () => "stored"));
    expect(log.filter((e) => e.evt !== "billing_synced")).toEqual([]);
  });

  it("a payment that fails in the trial ends the trial", async () => {
    const { id } = await paid();
    expect(await step(id, "fail")).toMatchObject({ status: "past_due", trialEnd: clock, periodEnd: new Date("2031-06-01T12:00:00Z") });
  });

  it("a trial that was cancelled and is ended early keeps the cancellation, at the end of the period it now has", async () => {
    const { id } = await paid();
    await step(id, "cancel");
    expect(await step(id, "end_trial")).toMatchObject({ status: "active", cancelAt: new Date("2031-06-01T12:00:00Z") });
  });

  it.each<[FakeStep[], FakeStep]>([
    [[], "pay"], [[], "resume"], [["end_trial"], "end_trial"], [["end_trial"], "pay"], [["fail"], "fail"], [["fail"], "end_trial"], [["cancel"], "cancel"],
    [["end_now"], "pay"], [["end_now"], "fail"], [["end_now"], "end_trial"], [["end_now"], "cancel"], [["end_now"], "resume"], [["end_now"], "end_now"],
  ])("after %j, %s doesn't fit: nothing changes and nothing is sent", async (before, name) => {
    const { id } = await paid();
    for (const earlier of before) await step(id, earlier);
    const was = await provider.subscription(id);
    delivered = [];
    await expect(provider.act(id, name)).rejects.toMatchObject({ code: "http-400" });
    expect(await provider.subscription(id)).toEqual(was);
    expect(delivered).toEqual([]);
  });

  it("of a subscription or checkout that doesn't exist is not found", async () => {
    await expect(provider.act("fsub_none", "cancel")).rejects.toMatchObject({ code: "http-404" });
    await expect(provider.act("fcs_none", "pay")).rejects.toMatchObject({ code: "http-404" });
    expect(await provider.getSubscription("fsub_none")).toBeNull();
    expect(await provider.checkout("fcs_none")).toBeNull();
    expect(await provider.subscription("fsub_none")).toBeNull();
  });

  it("two steps at once don't lose one", async () => {
    const { id } = await paid();
    await Promise.all([provider.act(id, "cancel"), provider.setSeats(id, 9, "now")]);
    expect(await provider.subscription(id)).toMatchObject({ seats: 9, cancelAt: expect.any(Date) });
  });

  it("a step sees the time that passed: a payment that fails after the trial is one of a paid period", async () => {
    const { id } = await paid();
    const trialEnd = after(14 * DAY);
    clock = after(20 * DAY);
    expect(await step(id, "fail")).toMatchObject({ status: "past_due", trialEnd, periodEnd: new Date("2031-06-15T12:00:00Z") });
  });

  it("nothing fits a subscription that time has ended", async () => {
    const { id } = await paid();
    await step(id, "cancel");
    clock = after(30 * DAY);
    delivered = [];
    await expect(provider.act(id, "resume")).rejects.toMatchObject({ code: "http-400" });
    expect(delivered).toEqual([]);
  });

  it("time passing sends no event: the provider knows, and our copy only once it asks", async () => {
    const { id } = await paid();
    await step(id, "cancel");
    delivered = [];
    clock = after(30 * DAY);
    expect(await provider.getSubscription(id)).toMatchObject({ status: "canceled" });
    expect(await copy(id)).toMatchObject({ status: "trialing" });
    expect(delivered).toEqual([]);
    expect(await syncSubscription(deps(), id)).toBe("applied");
    expect(await copy(id)).toMatchObject({ status: "canceled", endedAt: new Date("2031-05-15T12:00:00Z") });
  });
});

describe("what the other jobs ask it", () => {
  it("sets the number of seats, and tells us", async () => {
    const { id } = await paid();
    expect(await provider.setSeats(id, 8, "next_invoice")).toBe("done");
    await handle();
    expect(await copy(id)).toMatchObject({ seats: 8 });
    await step(id, "end_now");
    await expect(provider.setSeats(id, 9, "now")).rejects.toMatchObject({ code: "http-400" });
    await expect(provider.setSeats("fsub_none", 9, "now")).rejects.toMatchObject({ code: "http-404" });
  });

  it("stops the renewal, also when asked twice", async () => {
    const { id } = await paid();
    expect(await provider.stopRenewal(id)).toBe("done");
    expect(await provider.stopRenewal(id)).toBe("done");
    await handle();
    expect(await copy(id)).toMatchObject({ cancelAt: after(14 * DAY) });
  });

  it("opens the portal of the customer's own subscription, and remembers the way back", async () => {
    const { workspaceId, id } = await paid();
    const result = await beginPortal(deps(), { workspaceId, origin: ORIGIN, returnPath: "/settings/plan" });
    expect(result).toEqual({ ok: true, url: `${ORIGIN}/billing-test/portal/${id}` });
    expect(await provider.subscription(id)).toMatchObject({ returnUrl: `${ORIGIN}/settings/plan` });
    await expect(provider.openPortal({ customerId: "fcus_another", subscriptionId: id, returnUrl: ORIGIN })).rejects.toMatchObject({ code: "http-404" });
    expect(delivered).toEqual([]);
  });

  it("lists all but the ended ones, a page at a time", async () => {
    await db.delete(billingFakeRecords);
    const { id } = await paid();
    const ended = await paid();
    await step(ended.id, "end_now");
    const [record] = await db.select().from(billingFakeRecords).where(eq(billingFakeRecords.id, id));
    const ids = Array.from({ length: 150 }, (_, i) => `fsub_page_${String(i).padStart(3, "0")}`);
    await db.insert(billingFakeRecords).values(ids.map((other) => ({ ...record!, id: other })));
    const first = await provider.listSubscriptions(null);
    const second = await provider.listSubscriptions(first.next);
    expect(first.next).not.toBeNull();
    expect(second.next).toBeNull();
    expect([...first.rows, ...second.rows].map((r) => r.externalId).sort()).toEqual([id, ...ids].sort());
    expect(first.rows.length).toBeLessThanOrEqual(100);
  });

  it("lists them as they are now: a trial that is over as active, and none that time has ended", async () => {
    await db.delete(billingFakeRecords);
    const kept = await paid();
    const ending = await paid();
    await step(ending.id, "cancel");
    clock = after(30 * DAY);
    const { rows } = await provider.listSubscriptions(null);
    expect(rows).toEqual([expect.objectContaining({ externalId: kept.id, status: "active" })]);
  });

  it("a status we don't know is refused before it reaches the rules", async () => {
    const { id } = await paid();
    const before = await copy(id);
    const [record] = await db.select().from(billingFakeRecords).where(eq(billingFakeRecords.id, id));
    await db.update(billingFakeRecords).set({ data: { ...(record!.data as object), status: "on_hold" } }).where(eq(billingFakeRecords.id, id));
    await expect(provider.getSubscription(id)).rejects.toMatchObject({ code: "bad-answer" });
    await expect(syncSubscription(deps(), id)).rejects.toMatchObject({ code: "bad-answer" });
    expect(await copy(id)).toEqual(before);
  });
});

it("S27: nothing it logs holds the secret or an address", async () => {
  const workspaceId = await makeWorkspace();
  await checkoutFor(workspaceId);
  const checkoutId = await checkoutFor(workspaceId, { email: "new-canary7f3a@example.test" });
  await provider.act(checkoutId, "pay");
  await handle();
  expect(log.length).toBeGreaterThan(1);
  const text = JSON.stringify(log);
  for (const secret of [SECRET, "canary7f3a"]) expect(text).not.toContain(secret);
});
