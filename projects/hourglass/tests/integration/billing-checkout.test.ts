// CLK-458: starting a purchase and opening the portal. The provider is a stub with a scripted answer. On its own
// database, because one test locks a billing table. No sleeps: every race is held open by a lock or a held answer.
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import {
  beginCheckout, beginPortal, type BillingDeps, type BillingEvent, type CheckoutInput, type Provider, ProviderError, type ProviderSubscription,
  saveSubscription, syncSubscription, takeTicket,
} from "@/server/billing";
import { createMigratedThrowawayDb, type ThrowawayDb } from "../../scripts/lib/db";
import { untilBlockedBy } from "./helpers/barrier";

const { billingCheckouts, billingOpenCheckouts, billingSubscriptions, workspaces } = schema;
const ORIGIN = "https://app.example";
const EMAIL = "owner-canary7f3a@example.test";
const MINUTE = 60_000;

let own: ThrowawayDb;
let sql: postgres.Sql;
let db: ReturnType<typeof drizzle<typeof schema>>;
beforeAll(async () => {
  own = await createMigratedThrowawayDb("ci");
  sql = postgres(own.url, { max: 8, onnotice: () => {} });
  db = drizzle(sql, { schema });
});
afterAll(async () => {
  await sql?.end();
  await own?.drop();
});

type Page = { checkoutId: string; url: string };
type Portal = Parameters<Provider["openPortal"]>[0];
const pageOf = (i: CheckoutInput): Page => ({ checkoutId: `cs_${i.reference}`, url: `https://pay.example/${i.reference}` });
let asked: CheckoutInput[];
let portals: Portal[];
let closed: string[];
let checkoutAnswer: (i: CheckoutInput) => Promise<Page>;
let portalAnswer: () => Promise<{ url: string }>;
let subscriptionAnswer: ProviderSubscription | null;
let log: BillingEvent[];
let clock: Date;
beforeEach(() => {
  [asked, portals, closed, log, subscriptionAnswer] = [[], [], [], [], null];
  clock = new Date("2031-05-01T12:00:00Z");
  checkoutAnswer = async (i) => pageOf(i);
  portalAnswer = async () => ({ url: "https://pay.example/portal" });
});

const unused = () => {
  throw new Error("not a part of this test");
};
const provider: Provider = {
  id: "test",
  sellerOfRecord: "us",
  priceId: (key) => (key.startsWith("team_") ? `price_${key}` : null),
  priceKey: () => "team_monthly",
  startCheckout(i) {
    asked.push(i);
    return checkoutAnswer(i);
  },
  async closeCheckout(id) {
    closed.push(id);
    return { state: "closed" };
  },
  openPortal(i) {
    portals.push(i);
    return portalAnswer();
  },
  getSubscription: async () => subscriptionAnswer,
  listSubscriptions: unused,
  setSeats: unused,
  stopRenewal: unused,
  readWebhook: unused,
};
const deps = (): BillingDeps => ({ db, provider, now: () => clock, log: (e) => void log.push(e) });

async function makeWorkspace(): Promise<string> {
  const [row] = await db.insert(workspaces).values({ name: "Acme" }).returning({ id: workspaces.id });
  return row!.id;
}
const purchase = (workspaceId: string, over: Partial<Parameters<typeof beginCheckout>[1]> = {}) =>
  beginCheckout(deps(), { workspaceId, email: EMAIL, priceKey: "team_monthly", seats: 5, trialDays: 14, origin: ORIGIN, returnPath: "/settings/plan", ...over });
const rowsOf = (workspaceId: string) => db.select().from(billingCheckouts).where(eq(billingCheckouts.workspaceId, workspaceId)).orderBy(billingCheckouts.createdAt);
/** The checkouts of the workspace that can still be paid: their ids. */
const openOf = async (workspaceId: string) =>
  (await db.select().from(billingOpenCheckouts).where(eq(billingOpenCheckouts.workspaceId, workspaceId))).map((r) => r.checkoutId);
const later = (ms: number) => (clock = new Date(clock.getTime() + ms));
const failing = (code: ConstructorParameters<typeof ProviderError>[0]) => async () => {
  throw new ProviderError(code);
};
/** As a provider with idempotency keys: a reference it has seen takes no other address. */
function idempotent() {
  const seen = new Map<string, string>();
  return async (i: CheckoutInput) => {
    if ((seen.get(i.reference) ?? i.email) !== i.email) throw new ProviderError("http-400");
    seen.set(i.reference, i.email);
    return pageOf(i);
  };
}

let made = 0;
const subscription = (over: Partial<ProviderSubscription> = {}): ProviderSubscription => ({
  externalId: `sub_${++made}`, customerId: `cus_${made}`, priceId: "price_team_monthly", reference: null, status: "active", seats: 5,
  unitAmountMinor: 500, currency: "USD", interval: "month", trialEnd: null, periodEnd: new Date("2031-06-01T00:00:00Z"), cancelAt: null, endedAt: null,
  createdAt: new Date("2031-04-01T00:00:00Z"), ...over,
});
async function has(workspaceId: string, over: Partial<ProviderSubscription> = {}, by = "test"): Promise<ProviderSubscription> {
  const sub = subscription(over);
  await saveSubscription(db, { provider: by, ticket: await takeTicket(db), workspaceId, priceKey: "team_monthly", sub });
  return sub;
}

describe("a press on Subscribe", () => {
  it("opens one checkout for 60 minutes and answers with the provider's page", async () => {
    const ws = await makeWorkspace();
    const result = await purchase(ws);
    const [row, ...more] = await rowsOf(ws);
    expect(more).toEqual([]);
    const expiresAt = new Date(clock.getTime() + 60 * MINUTE);
    expect(row).toMatchObject({ provider: "test", priceKey: "team_monthly", seats: 5, trialDays: 14, externalId: `cs_${row!.id}`, createdAt: clock, expiresAt });
    expect(result).toEqual({ ok: true, url: `https://pay.example/${row!.id}` });
    expect(asked).toEqual([
      {
        reference: row!.id, priceId: "price_team_monthly", seats: 5, trialDays: 14, email: EMAIL, expiresAt,
        successUrl: "https://app.example/settings/plan?from=checkout", cancelUrl: "https://app.example/settings/plan",
      },
    ]);
    expect(log).toEqual([]);
  });

  it("S10: two at once make one checkout and one page", async () => {
    const ws = await makeWorkspace();
    let both: Promise<unknown[]> | undefined;
    // Share mode lets the row be looked for and stops it from being written, so the two are really side by side.
    await sql.begin(async (holder) => {
      await holder`lock table billing_checkouts in share mode`;
      const [me] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
      both = Promise.all([purchase(ws), purchase(ws)]);
      both.catch(() => {}); // awaited below
      await untilBlockedBy(sql, me!.pid, 2);
    });
    const [first, second] = await both!;
    const rows = await rowsOf(ws);
    expect(rows).toHaveLength(1);
    expect(first).toEqual({ ok: true, url: `https://pay.example/${rows[0]!.id}` });
    expect(second).toEqual(first);
    expect(asked.map((a) => a.reference)).toEqual([rows[0]!.id, rows[0]!.id]);
  });

  it("gets the same page again while at least 10 minutes are left, then a new one", async () => {
    const ws = await makeWorkspace();
    const first = await purchase(ws);
    later(50 * MINUTE);
    expect(await purchase(ws)).toEqual(first);
    expect(asked[1]!.expiresAt).toEqual(asked[0]!.expiresAt);
    later(1);
    expect(await purchase(ws)).not.toEqual(first);
    expect(await rowsOf(ws)).toHaveLength(2);
  });

  it.each([
    ["another price", { priceKey: "team_yearly" }],
    ["other seats", { seats: 6 }],
    ["another trial", { trialDays: 0 }],
  ])("with %s, gets a page of its own", async (_, change) => {
    const ws = await makeWorkspace();
    await purchase(ws);
    await purchase(ws, change);
    expect(await rowsOf(ws)).toHaveLength(2);
    expect(new Set(asked.map((a) => a.reference)).size).toBe(2);
  });

  it("is not handed a checkout from before the latest subscription: that one may be paid already", async () => {
    const ws = await makeWorkspace();
    const first = await purchase(ws);
    later(MINUTE);
    await has(ws, { status: "canceled", createdAt: clock });
    later(MINUTE);
    expect(await purchase(ws)).not.toEqual(first);
    expect(await purchase(ws)).toEqual({ ok: true, url: `https://pay.example/${asked[1]!.reference}` });
    expect(await rowsOf(ws)).toHaveLength(2);
  });

  it("keeps the same page while a first payment is pending, so that no second one can be paid", async () => {
    const ws = await makeWorkspace();
    const first = await purchase(ws);
    later(MINUTE);
    await has(ws, { status: "incomplete", createdAt: clock });
    later(MINUTE);
    expect(await purchase(ws)).toEqual(first);
    expect(await rowsOf(ws)).toHaveLength(1);
  });

  it("never gets another workspace's checkout, or one of another provider", async () => {
    const [a, b] = [await makeWorkspace(), await makeWorkspace()];
    await db.insert(billingCheckouts).values({ workspaceId: b, provider: "other", priceKey: "team_monthly", seats: 5, trialDays: 14, createdAt: clock, expiresAt: new Date(clock.getTime() + 60 * MINUTE) });
    await purchase(a);
    await purchase(b);
    expect(await rowsOf(a)).toHaveLength(1);
    expect(await rowsOf(b)).toHaveLength(2);
    expect(asked[0]!.reference).not.toBe(asked[1]!.reference);
  });

  it.each(["trialing", "active", "past_due", "paused", "unpaid"] as const)("S12: is refused while a subscription is %s", async (status) => {
    const ws = await makeWorkspace();
    await has(ws, { status });
    expect(await purchase(ws)).toEqual({ ok: false, code: "already_subscribed" });
    expect(await rowsOf(ws)).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("S12: is refused also when the live one is at another provider: it is still charged", async () => {
    const ws = await makeWorkspace();
    await has(ws, {}, "other");
    expect(await purchase(ws)).toEqual({ ok: false, code: "already_subscribed" });
  });

  it.each(["canceled", "incomplete"] as const)("goes ahead when the only subscription is %s, or another workspace's", async (status) => {
    const ws = await makeWorkspace();
    await has(ws, { status });
    await has(await makeWorkspace());
    expect(await purchase(ws)).toMatchObject({ ok: true });
  });

  it("for a price we don't sell answers provider_failed without asking", async () => {
    const ws = await makeWorkspace();
    expect(await purchase(ws, { priceKey: "gold" })).toEqual({ ok: false, code: "provider_failed" });
    expect(asked).toEqual([]);
    expect(log).toEqual([{ evt: "billing_failed", step: "checkout", provider: "test", workspaceId: ws, code: "bad-id" }]);
  });
});

describe("when the provider fails", () => {
  it("the checkout is closed, never deleted, and the next press has a new reference", async () => {
    const ws = await makeWorkspace();
    checkoutAnswer = failing("http-503");
    expect(await purchase(ws)).toEqual({ ok: false, code: "provider_failed" });
    expect(await rowsOf(ws)).toEqual([expect.objectContaining({ id: asked[0]!.reference, expiresAt: new Date(clock.getTime() + 60 * MINUTE), externalId: null })]);
    expect(await openOf(ws)).toEqual([]);
    expect(log).toEqual([{ evt: "billing_failed", step: "checkout", provider: "test", workspaceId: ws, code: "http-503" }]);
    checkoutAnswer = async (i) => pageOf(i);
    expect(await purchase(ws)).toMatchObject({ ok: true });
    expect(asked[1]!.reference).not.toBe(asked[0]!.reference);
    expect(await rowsOf(ws)).toHaveLength(2);
  });

  it("closes only the checkout whose request failed: another workspace's stays open", async () => {
    const [ws, other] = [await makeWorkspace(), await makeWorkspace()];
    await purchase(other);
    checkoutAnswer = failing("http-503");
    await purchase(ws);
    expect(await openOf(ws)).toEqual([]);
    expect(await openOf(other)).toEqual([asked[0]!.reference]);
  });

  it.each(["http-429", "timeout", "network"] as const)("closes the checkout after %s too: the next press has a new reference", async (code) => {
    const ws = await makeWorkspace();
    checkoutAnswer = failing(code);
    await purchase(ws);
    expect(await openOf(ws)).toEqual([]);
    checkoutAnswer = async (i) => pageOf(i);
    await purchase(ws);
    expect(asked[1]!.reference).not.toBe(asked[0]!.reference);
  });

  it("keeps the checkout after http-409: another press is being answered with that reference right now", async () => {
    const ws = await makeWorkspace();
    checkoutAnswer = failing("http-409");
    await purchase(ws);
    expect(await openOf(ws)).toEqual([asked[0]!.reference]);
    checkoutAnswer = async (i) => pageOf(i);
    expect(await purchase(ws)).toMatchObject({ ok: true });
    expect(asked[1]!.reference).toBe(asked[0]!.reference);
  });

  it.each([
    ["http-409", { ok: true }],
    ["timeout", { ok: false, code: "replaced" }],
  ] as const)("S11: the second of two calls fails (%s) while the first succeeds: the reference still resolves", async (code, answer) => {
    const ws = await makeWorkspace();
    const first = Promise.withResolvers<Page>();
    const arrived = Promise.withResolvers<CheckoutInput>();
    checkoutAnswer = (i) => {
      arrived.resolve(i);
      return first.promise;
    };
    const winner = purchase(ws);
    const { reference } = await arrived.promise;
    checkoutAnswer = failing(code);
    expect(await purchase(ws)).toEqual({ ok: false, code: "provider_failed" });
    first.resolve(pageOf(asked[0]!));
    expect(await winner).toMatchObject(answer);
    expect(asked.map((a) => a.reference)).toEqual([reference, reference]);

    // Should somebody pay on that page after all, the money has a workspace.
    subscriptionAnswer = subscription({ reference });
    expect(await syncSubscription(deps(), subscriptionAnswer.externalId)).toBe("applied");
    const [copy] = await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.externalId, subscriptionAnswer.externalId));
    expect(copy?.workspaceId).toBe(ws);
  });

  it("a reused checkout refused because an input changed gets one new try with a new one", async () => {
    const ws = await makeWorkspace();
    checkoutAnswer = idempotent();
    await purchase(ws);
    later(MINUTE);
    const result = await purchase(ws, { email: "new@example.test" });
    const [old, fresh] = await rowsOf(ws);
    expect(result).toEqual({ ok: true, url: `https://pay.example/${fresh!.id}` });
    expect(asked.map((a) => a.reference)).toEqual([old!.id, old!.id, fresh!.id]);
    expect(closed).toEqual([`cs_${old!.id}`]);
    expect(await openOf(ws)).toEqual([fresh!.id]);
    expect(fresh!.expiresAt).toEqual(new Date(clock.getTime() + 60 * MINUTE));
  });

  it("and when the new one fails too, that is provider_failed: never a third", async () => {
    const ws = await makeWorkspace();
    await purchase(ws);
    asked = [];
    checkoutAnswer = failing("http-400");
    expect(await purchase(ws)).toEqual({ ok: false, code: "provider_failed" });
    expect(asked).toHaveLength(2);
    expect(await rowsOf(ws)).toHaveLength(2);
    expect(await openOf(ws)).toEqual([]);
  });

  it("a new checkout that is refused is not tried again", async () => {
    const ws = await makeWorkspace();
    checkoutAnswer = failing("http-400");
    await purchase(ws);
    expect(asked).toHaveLength(1);
  });

  it.each(["http-409", "http-429", "http-500", "timeout", "network", "bad-answer"] as const)("a reused checkout is not tried again after %s", async (code) => {
    const ws = await makeWorkspace();
    await purchase(ws);
    asked = [];
    checkoutAnswer = failing(code);
    expect(await purchase(ws)).toEqual({ ok: false, code: "provider_failed" });
    expect(asked).toHaveLength(1);
    expect(await openOf(ws)).toEqual([asked[0]!.reference]); // its page was handed out, and still works
    expect(closed).toEqual([]);
  });

  it("an error that is not the provider's is passed on", async () => {
    checkoutAnswer = async () => {
      throw new TypeError("a bug");
    };
    await expect(purchase(await makeWorkspace())).rejects.toThrow("a bug");
  });
});

describe("the way back keeps what the page asked for", () => {
  it("a query and a fragment, with the note about the payment added", async () => {
    const ws = await makeWorkspace();
    await purchase(ws, { returnPath: "/settings/plan?tab=billing#top" });
    expect(asked[0]).toMatchObject({
      successUrl: `${ORIGIN}/settings/plan?tab=billing&from=checkout#top`,
      cancelUrl: `${ORIGIN}/settings/plan?tab=billing#top`,
    });
  });
});

describe("the address somebody is sent to", () => {
  const LOCAL = "http://localhost:3000";

  it.each([
    "http://pay.example/x", "javascript:alert(1)", "data:text/html,x", "blob:https://app.example/x", "//evil.example/x", "/relative", "",
  ])("is refused: %j", async (url) => {
    const ws = await makeWorkspace();
    checkoutAnswer = async () => ({ checkoutId: "cs_1", url });
    expect(await purchase(ws)).toEqual({ ok: false, code: "provider_failed" });
    expect(await rowsOf(ws)).toEqual([expect.objectContaining({ externalId: null })]);
    expect(await openOf(ws)).toEqual([]);
    expect(log).toEqual([expect.objectContaining({ code: "bad-answer" })]);
  });

  it.each(["http://localhost:3001/x", "http://localhost.evil.example:3000/x", "http://127.0.0.1:3000/x"])("is refused next to our http origin: %s", async (url) => {
    checkoutAnswer = async () => ({ checkoutId: "cs_1", url });
    expect(await purchase(await makeWorkspace(), { origin: LOCAL })).toEqual({ ok: false, code: "provider_failed" });
  });

  it.each(["http://u:p@localhost:3000/x", "https://app.example@other.example/", "https://u:p@pay.example/x"])("is refused with a name in it: %s", async (url) => {
    const ws = await makeWorkspace();
    checkoutAnswer = async () => ({ checkoutId: "cs_1", url });
    expect(await beginCheckout(deps(), { workspaceId: ws, email: EMAIL, priceKey: "team_monthly", seats: 5, trialDays: 14, origin: LOCAL, returnPath: "/plan" })).toEqual({ ok: false, code: "provider_failed" });
  });

  it.each([
    ["https:pay.example/x", "https://pay.example/x"],
    ["\thttps://pay.example/x", "https://pay.example/x"],
  ])("is the address as it was read, not the text that came: %j", async (url, read) => {
    const ws = await makeWorkspace();
    checkoutAnswer = async () => ({ checkoutId: "cs_1", url });
    expect(await purchase(ws)).toEqual({ ok: true, url: read });
  });

  it.each([`${LOCAL}/billing-test/checkout/1`, "https://pay.example/x"])("is taken: %s", async (url) => {
    checkoutAnswer = async () => ({ checkoutId: "cs_1", url });
    expect(await purchase(await makeWorkspace(), { origin: LOCAL })).toEqual({ ok: true, url });
  });
});

describe("the way back is a page of our own", () => {
  it.each([
    ["another host", "//other.example/x"],
    ["a backslash as the second slash", "/\\other.example"],
    ["a scheme without slashes", "https:other.example"],
    ["a full address", "https://other.example/x"],
    ["a full address of our own origin", "https://app.example/x"],
    ["a script address", "javascript:alert(1)"],
    ["user info before another host", "//app.example@other.example"],
    ["user info in a full address", "https://app.example@other.example/"],
    ["a leading tab", "\t//other.example"],
    ["a leading newline", "\n//other.example"],
    ["a tab after the slash", "/\t/other.example"],
    ["encoded slashes", "/%2F%2Fother.example"],
    ["encoded, with no slash in front", "%2F%2Fother.example"],
    ["an encoded backslash", "/%5Cother.example"],
    ["dot segments", "/.//other.example"],
    ["no slash in front", "settings/plan"],
    ["nothing", ""],
  ])("%s is refused before anything is stored or asked", async (_, returnPath) => {
    const ws = await makeWorkspace();
    await expect(purchase(ws, { returnPath })).rejects.toThrow("returnPath");
    expect(await rowsOf(ws)).toEqual([]);
    await has(ws);
    await expect(beginPortal(deps(), { workspaceId: ws, origin: ORIGIN, returnPath })).rejects.toThrow("returnPath");
    expect([asked, portals]).toEqual([[], []]);
  });
});

describe("opening the portal", () => {
  const portal = (workspaceId: string) => beginPortal(deps(), { workspaceId, origin: ORIGIN, returnPath: "/settings/plan" });

  it("without a subscription answers no_subscription, and asks nothing", async () => {
    const ws = await makeWorkspace();
    await has(await makeWorkspace());
    await has(ws, {}, "other");
    expect(await portal(ws)).toEqual({ ok: false, code: "no_subscription" });
    expect(portals).toEqual([]);
  });

  it("names the workspace's own customer and subscription, and comes back to us", async () => {
    const ws = await makeWorkspace();
    const sub = await has(ws);
    await has(await makeWorkspace());
    expect(await portal(ws)).toEqual({ ok: true, url: "https://pay.example/portal" });
    expect(portals).toEqual([{ customerId: sub.customerId, subscriptionId: sub.externalId, returnUrl: "https://app.example/settings/plan" }]);
  });

  it("is for one that can still be charged before a newer one that ended, and for the newest of those", async () => {
    const ws = await makeWorkspace();
    await has(ws, { createdAt: new Date("2031-01-01T00:00:00Z") });
    const live = await has(ws, { status: "past_due", createdAt: new Date("2031-02-01T00:00:00Z") });
    await has(ws, { status: "canceled", createdAt: new Date("2031-03-01T00:00:00Z") });
    await portal(ws);
    expect(portals[0]!.subscriptionId).toBe(live.externalId);
  });

  it("is there for an ended one, for the invoices", async () => {
    const ws = await makeWorkspace();
    await has(ws, { status: "canceled" });
    expect(await portal(ws)).toMatchObject({ ok: true });
  });

  it.each<[string, () => Promise<{ url: string }>, string]>([
    ["the provider fails", failing("network"), "network"],
    ["the address is foreign", async () => ({ url: "javascript:alert(1)" }), "bad-answer"],
  ])("answers provider_failed when %s", async (_, answer, code) => {
    const ws = await makeWorkspace();
    await has(ws);
    portalAnswer = answer;
    expect(await portal(ws)).toEqual({ ok: false, code: "provider_failed" });
    expect(log).toEqual([{ evt: "billing_failed", step: "portal", provider: "test", workspaceId: ws, code }]);
  });
});
