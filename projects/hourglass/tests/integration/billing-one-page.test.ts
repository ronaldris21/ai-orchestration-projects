// CLK-458 part 3: a workspace has one checkout that can still be paid. Against the test provider, so that "can be paid"
// is tried and not assumed. Races are held open by a held answer, never by a sleep.
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { beginCheckout, type BillingDeps, type BillingEvent, fakeProvider, type Provider, ProviderError, syncSubscription } from "@/server/billing";
import { createMigratedThrowawayDb, type MigratedThrowawayDb } from "../../scripts/lib/db";
import { untilBlockedBy } from "./helpers/barrier";

const { billingCheckouts, billingOpenCheckouts, billingSubscriptions, workspaces } = schema;
const ORIGIN = "http://localhost:3000";
const MINUTE = 60_000;
const DAY = 86_400_000;
const PRICES = [
  { key: "team_monthly", interval: "month", amountMinor: 500, currency: "USD" },
  { key: "team_yearly", interval: "year", amountMinor: 5000, currency: "USD" },
] as const;

let own: MigratedThrowawayDb;
let sql: postgres.Sql;
let db: ReturnType<typeof drizzle<typeof schema>>;
let fake: ReturnType<typeof fakeProvider>;
beforeAll(async () => {
  own = await createMigratedThrowawayDb("ci");
  // As the role the app gets: a grant that is missing, or one too many, shows here.
  sql = postgres(own.appUrl, { max: 8, onnotice: () => {}, connection: { lock_timeout: 5_000 } });
  db = drizzle(sql, { schema });
  // Every event is lost: what the app knows here, it asked for.
  fake = fakeProvider({ db, secret: "made-up-for-these-tests", origin: ORIGIN, now: () => clock, prices: PRICES, deliver: async () => {} });
});
afterAll(async () => {
  await sql?.end();
  await own?.drop();
});

let clock: Date;
let log: BillingEvent[];
let calls: string[];
/** Replaced by a test to script one answer. */
let start: Provider["startCheckout"];
let close: Provider["closeCheckout"];
/** What the provider says about a subscription instead of the truth: another status, or a failure. */
let answerAs: "incomplete" | "canceled" | ProviderError | null;
beforeEach(() => {
  clock = new Date("2031-05-01T12:00:00Z");
  [log, calls, answerAs] = [[], [], null];
  start = (i) => fake.startCheckout(i);
  close = (id) => fake.closeCheckout(id);
});
const provider = (): Provider => ({
  ...fake,
  startCheckout: (i) => (calls.push(`start ${i.reference}`), start(i)),
  closeCheckout: (id) => (calls.push(`close ${id}`), close(id)),
  async getSubscription(id) {
    if (answerAs instanceof Error) throw answerAs;
    const found = await fake.getSubscription(id);
    return found && { ...found, status: answerAs ?? found.status };
  },
});
const deps = (): BillingDeps => ({ db, provider: provider(), now: () => clock, log: (e) => void log.push(e) });

async function makeWorkspace(): Promise<string> {
  const [row] = await db.insert(workspaces).values({ name: "Acme" }).returning({ id: workspaces.id });
  return row!.id;
}
type Over = Partial<Parameters<typeof beginCheckout>[1]>;
const press = (workspaceId: string, over: Over = {}) =>
  beginCheckout(deps(), { workspaceId, email: "owner@example.test", priceKey: "team_monthly", seats: 5, trialDays: 14, origin: ORIGIN, returnPath: "/plan", ...over });
const YEARLY: Over = { priceKey: "team_yearly" };
const pageIn = (result: Awaited<ReturnType<typeof press>>) => {
  if (!result.ok) throw new Error(result.code);
  return result.url.split("/").at(-1)!;
};
const rowsOf = (workspaceId: string) => db.select().from(billingCheckouts).where(eq(billingCheckouts.workspaceId, workspaceId)).orderBy(billingCheckouts.createdAt);
const openOf = (workspaceId: string) => db.select().from(billingOpenCheckouts).where(eq(billingOpenCheckouts.workspaceId, workspaceId));
const copiesOf = (workspaceId: string) => db.select().from(billingSubscriptions).where(eq(billingSubscriptions.workspaceId, workspaceId));
const later = (ms: number) => (clock = new Date(clock.getTime() + ms));
const failing = (code: ConstructorParameters<typeof ProviderError>[0]) => async () => {
  throw new ProviderError(code);
};
const pay = (page: string) => fake.act(page, "pay");
const REFUSED = { code: "http-400" };

/** Parks the next request for a page until `answer` runs. */
function parkStart() {
  const arrived = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const before = start;
  start = async (i) => {
    start = before;
    arrived.resolve();
    await gate.promise;
    return fake.startCheckout(i);
  };
  return { arrived: arrived.promise, answer: gate.resolve };
}

describe("one page that can be paid", () => {
  it.each<[string, number, Over]>([
    ["S31: another price", 0, YEARLY],
    ["somebody joined", 0, { seats: 6 }],
    ["another trial", 0, { trialDays: 0 }],
    ["under 10 minutes left", 50 * MINUTE + 1, {}],
  ])("%s: the first page is closed before the second is asked for, and can't be paid", async (_, wait, change) => {
    const ws = await makeWorkspace();
    const first = pageIn(await press(ws));
    later(wait);
    calls = [];
    const second = pageIn(await press(ws, change));
    const [, row] = await rowsOf(ws);
    expect(calls).toEqual([`close ${first}`, `start ${row!.id}`]);
    expect(await openOf(ws)).toEqual([{ workspaceId: ws, checkoutId: row!.id }]);
    await expect(pay(first)).rejects.toMatchObject(REFUSED);
    await pay(second);
    expect((await fake.checkout(first))!.subscriptionId).toBeNull();
    expect((await fake.checkout(second))!.subscriptionId).not.toBeNull();
  });

  it("S32: both pressed at the same moment, 20 times: one open checkout, one address that works, and the other press is told", async () => {
    for (let round = 0; round < 20; round++) {
      const ws = await makeWorkspace();
      const both = Promise.withResolvers<void>();
      let asked = 0;
      start = async (i) => {
        if (++asked === 2) both.resolve();
        await both.promise;
        return fake.startCheckout(i);
      };
      const results = await Promise.all([press(ws), press(ws, YEARLY)]);
      expect(results.map((r) => (r.ok ? "page" : r.code)).sort()).toEqual(["page", "replaced"]);
      const [open, ...more] = await openOf(ws);
      expect(more).toEqual([]);
      const rows = await rowsOf(ws);
      const winner = rows.find((r) => r.id === open!.checkoutId)!;
      expect(results).toContainEqual({ ok: true, url: `${ORIGIN}/billing-test/checkout/${winner.externalId}` });
      await pay(winner.externalId!);
      const loser = rows.find((r) => r.id !== winner.id)!;
      expect(loser.externalId).toBeNull();
      await expect(pay(`fcs_${loser.id.replaceAll("-", "")}`)).rejects.toMatchObject(REFUSED);
    }
  });

  it("S33: the first is paid while the second is asked for: no second page, and the plan is there without the event", async () => {
    const ws = await makeWorkspace();
    const first = pageIn(await press(ws));
    close = async (id) => {
      await pay(id);
      return fake.closeCheckout(id);
    };
    expect(await press(ws, YEARLY)).toEqual({ ok: false, code: "already_subscribed" });
    expect(await rowsOf(ws)).toHaveLength(1);
    expect(await copiesOf(ws)).toEqual([expect.objectContaining({ externalId: (await fake.checkout(first))!.subscriptionId, status: "trialing", priceKey: "team_monthly" })]);
    expect(await openOf(ws)).toEqual([]);
  });

  it("S34: paid in the last minute, the event is late, and Subscribe again after the hour: no second page", async () => {
    const ws = await makeWorkspace();
    const first = pageIn(await press(ws));
    later(59 * MINUTE);
    await pay(first);
    later(2 * MINUTE);
    expect(await press(ws)).toEqual({ ok: false, code: "already_subscribed" });
    expect(await rowsOf(ws)).toHaveLength(1);
    expect(await copiesOf(ws)).toHaveLength(1);
  });

  it.each(["timeout", "network", "http-409", "http-500", "http-404"] as const)("S35: closing fails (%s): no new page, and the old one still works", async (code) => {
    const ws = await makeWorkspace();
    const first = pageIn(await press(ws));
    close = failing(code);
    expect(await press(ws, YEARLY)).toEqual({ ok: false, code: "provider_failed" });
    const [row, ...more] = await rowsOf(ws);
    expect(more).toEqual([]);
    expect(await openOf(ws)).toEqual([{ workspaceId: ws, checkoutId: row!.id }]);
    expect(log).toEqual([{ evt: "billing_failed", step: "close-checkout", provider: "fake", workspaceId: ws, code }]);
    expect(pageIn(await press(ws))).toBe(first);
    await pay(first);
  });

  it("the first press is slow, the second is answered 409, the third wants it again: one page", async () => {
    const ws = await makeWorkspace();
    const slow = parkStart();
    const first = press(ws);
    await slow.arrived;
    start = failing("http-409");
    expect(await press(ws)).toEqual({ ok: false, code: "provider_failed" });
    start = (i) => fake.startCheckout(i);
    const third = pageIn(await press(ws));
    slow.answer();
    expect(pageIn(await first)).toBe(third);
    expect(await rowsOf(ws)).toHaveLength(1);
  });

  it("and when the third wants another price, the slow one is closed and never handed out", async () => {
    const ws = await makeWorkspace();
    const slow = parkStart();
    const first = press(ws);
    await slow.arrived;
    start = failing("http-409");
    await press(ws);
    start = (i) => fake.startCheckout(i);
    const third = pageIn(await press(ws, YEARLY));
    slow.answer();
    expect(await first).toEqual({ ok: false, code: "replaced" });
    const [late] = await rowsOf(ws);
    await expect(pay(`fcs_${late!.id.replaceAll("-", "")}`)).rejects.toMatchObject(REFUSED);
    await pay(third);
  });

  it("no answer in time, then another try: a new reference, and the late page is never handed out", async () => {
    const ws = await makeWorkspace();
    start = async (i) => {
      await fake.startCheckout(i); // it did arrive
      throw new ProviderError("timeout");
    };
    expect(await press(ws)).toEqual({ ok: false, code: "provider_failed" });
    expect(await openOf(ws)).toEqual([]);
    start = (i) => fake.startCheckout(i);
    const page = pageIn(await press(ws));
    const [late, fresh] = await rowsOf(ws);
    expect(late!.externalId).toBeNull();
    expect(fresh!.externalId).toBe(page);
    expect(await openOf(ws)).toEqual([{ workspaceId: ws, checkoutId: fresh!.id }]);
  });

  it("a page that couldn't be closed after it was replaced is still not handed out", async () => {
    const ws = await makeWorkspace();
    const slow = parkStart();
    const first = press(ws);
    await slow.arrived;
    await press(ws, YEARLY);
    close = failing("network");
    slow.answer();
    expect(await first).toEqual({ ok: false, code: "replaced" });
    expect(log).toEqual([expect.objectContaining({ step: "close-checkout", code: "network" })]);
  });

  it("a request that fails late closes its own checkout, not the one that took its place", async () => {
    const ws = await makeWorkspace();
    const gate = Promise.withResolvers<void>();
    const arrived = Promise.withResolvers<void>();
    start = async () => {
      arrived.resolve();
      await gate.promise;
      throw new ProviderError("timeout");
    };
    const first = press(ws);
    await arrived.promise;
    start = (i) => fake.startCheckout(i);
    await press(ws, YEARLY);
    const before = await openOf(ws);
    gate.resolve();
    expect(await first).toEqual({ ok: false, code: "provider_failed" });
    expect(before).toHaveLength(1);
    expect(await openOf(ws)).toEqual(before);
  });
});

describe("a checkout that was paid", () => {
  it("but isn't in our copy yet: confirming, and no new page until it is", async () => {
    const ws = await makeWorkspace();
    const first = pageIn(await press(ws));
    await pay(first);
    close = async () => ({ state: "paid", subscriptionId: null });
    expect(await press(ws, YEARLY)).toEqual({ ok: false, code: "confirming" });
    close = async () => ({ state: "paid", subscriptionId: "fsub_notthere" });
    expect(await press(ws, YEARLY)).toEqual({ ok: false, code: "confirming" });
    expect(await openOf(ws)).toHaveLength(1);
    expect(await rowsOf(ws)).toHaveLength(1);
    close = (id) => fake.closeCheckout(id);
    expect(await press(ws, YEARLY)).toEqual({ ok: false, code: "already_subscribed" });
    expect(await openOf(ws)).toEqual([]);
  });

  it("with its first payment still pending: confirming, and it stays open", async () => {
    const ws = await makeWorkspace();
    const first = pageIn(await press(ws));
    await pay(first);
    answerAs = "incomplete";
    for (let again = 0; again < 2; again++) expect(await press(ws, YEARLY)).toEqual({ ok: false, code: "confirming" });
    expect(await copiesOf(ws)).toEqual([expect.objectContaining({ status: "incomplete" })]);
    expect(await openOf(ws)).toHaveLength(1);
  });

  it("and its first payment never went through: the provider ends it, and the next press gets a page", async () => {
    const ws = await makeWorkspace();
    await pay(pageIn(await press(ws)));
    answerAs = "incomplete";
    expect(await press(ws, YEARLY)).toEqual({ ok: false, code: "confirming" });
    answerAs = "canceled";
    const second = pageIn(await press(ws, YEARLY));
    expect(await copiesOf(ws)).toEqual([expect.objectContaining({ status: "canceled" })]);
    expect(await openOf(ws)).toEqual([{ workspaceId: ws, checkoutId: (await rowsOf(ws))[1]!.id }]);
    await pay(second);
  });

  it("and the provider can't say more: confirming, no new page, and a line in the log", async () => {
    const ws = await makeWorkspace();
    await pay(pageIn(await press(ws)));
    answerAs = new ProviderError("timeout");
    expect(await press(ws, YEARLY)).toEqual({ ok: false, code: "confirming" });
    expect(log).toEqual([{ evt: "billing_failed", step: "close-checkout", provider: "fake", workspaceId: ws, code: "timeout" }]);
    expect(await openOf(ws)).toHaveLength(1);
  });

  it("and ended since, lets somebody buy again", async () => {
    const ws = await makeWorkspace();
    const first = pageIn(await press(ws));
    await pay(first);
    const id = (await fake.checkout(first))!.subscriptionId!;
    await fake.act(id, "end_now");
    await syncSubscription(deps(), id);
    later(MINUTE);
    const second = pageIn(await press(ws));
    expect(second).not.toBe(first);
    await pay(second);
  });
});

describe("a checkout the provider doesn't know", () => {
  it("blocks until 24 hours after its hour, and then is given up with an error line", async () => {
    const ws = await makeWorkspace();
    await press(ws);
    const [row] = await rowsOf(ws);
    close = failing("http-404");
    clock = new Date(row!.expiresAt.getTime() + DAY - 1);
    expect(await press(ws)).toEqual({ ok: false, code: "provider_failed" });
    later(1);
    log = [];
    expect(await press(ws)).toMatchObject({ ok: true });
    expect(log).toEqual([{ evt: "billing_gave_up", step: "close-checkout", provider: "fake", workspaceId: ws, code: "http-404" }]);
  });

  it("another provider's is not asked about here, and blocks as long", async () => {
    const ws = await makeWorkspace();
    await press(ws);
    await db.update(billingCheckouts).set({ provider: "other" }).where(eq(billingCheckouts.workspaceId, ws));
    calls = [];
    expect(await press(ws)).toEqual({ ok: false, code: "provider_failed" });
    expect(calls).toEqual([]);
    later(25 * 60 * MINUTE);
    expect(await press(ws)).toMatchObject({ ok: true });
  });

  it("any other failure never gives it up", async () => {
    const ws = await makeWorkspace();
    await press(ws);
    close = failing("network");
    later(30 * DAY);
    expect(await press(ws)).toEqual({ ok: false, code: "provider_failed" });
    expect(await openOf(ws)).toHaveLength(1);
  });
});

describe("closing at the test provider", () => {
  it("says what became of the page, each time it is asked", async () => {
    const [open, paid, late] = [pageIn(await press(await makeWorkspace())), pageIn(await press(await makeWorkspace())), pageIn(await press(await makeWorkspace()))];
    await pay(paid);
    for (let twice = 0; twice < 2; twice++) {
      expect(await fake.closeCheckout(open)).toEqual({ state: "closed" });
      expect(await fake.closeCheckout(paid)).toEqual({ state: "paid", subscriptionId: (await fake.checkout(paid))!.subscriptionId });
    }
    later(61 * MINUTE);
    expect(await fake.closeCheckout(late)).toEqual({ state: "closed" });
    await expect(fake.closeCheckout("fcs_none")).rejects.toMatchObject({ code: "http-404" });
  });

  it.each(["pay", "close"] as const)("and a payment at the same moment wait for each other (%s first)", async (first) => {
    const page = pageIn(await press(await makeWorkspace()));
    const run = { pay: () => pay(page).then(() => "paid", (e: ProviderError) => e.code), close: () => fake.closeCheckout(page).then((a) => a.state) };
    const second = first === "pay" ? "close" : "pay";
    let both: Promise<string>[] = [];
    await sql.begin(async (holder) => {
      await holder`select 1 from billing_fake_records where id = ${page} for update`;
      const [me] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
      both = [run[first]()];
      await untilBlockedBy(sql, me!.pid, 1);
      both.push(run[second]());
      await untilBlockedBy(sql, me!.pid, 2);
    });
    const answers = await Promise.all(both);
    expect(answers).toEqual(first === "pay" ? ["paid", "paid"] : ["closed", "http-400"]);
  });
});

describe("the database keeps the rule, whatever the code does", () => {
  const checkout = async (workspaceId: string) => {
    const [row] = await db.insert(billingCheckouts).values({ workspaceId, provider: "fake", priceKey: "team_monthly", seats: 1, trialDays: 0, expiresAt: clock }).returning();
    return row!.id;
  };
  const refusal = (run: PromiseLike<unknown>) => Promise.resolve(run).then(() => "done", (e: { cause?: { code?: string } }) => e.cause?.code);

  it("no second open checkout, and no removing of an open one", async () => {
    const ws = await makeWorkspace();
    const [a, b] = [await checkout(ws), await checkout(ws)];
    await db.insert(billingOpenCheckouts).values({ workspaceId: ws, checkoutId: a });
    expect(await refusal(db.insert(billingOpenCheckouts).values({ workspaceId: ws, checkoutId: b }))).toBe("23505");
    expect(await refusal(db.insert(billingOpenCheckouts).values({ workspaceId: await makeWorkspace(), checkoutId: a }))).toBe("23505");
    expect(await refusal(db.delete(billingCheckouts).where(eq(billingCheckouts.id, a)))).toBe("23503");
    expect(await refusal(db.delete(billingCheckouts).where(eq(billingCheckouts.id, b)))).toBe("done");
  });

  it("the app can't turn an open checkout into another", async () => {
    const ws = await makeWorkspace();
    const [a, b] = [await checkout(ws), await checkout(ws)];
    await db.insert(billingOpenCheckouts).values({ workspaceId: ws, checkoutId: a });
    expect(await refusal(db.update(billingOpenCheckouts).set({ checkoutId: b }).where(eq(billingOpenCheckouts.workspaceId, ws)))).toBe("42501");
    expect(await openOf(ws)).toEqual([{ workspaceId: ws, checkoutId: a }]);
  });

  it("both rows go with their workspace", async () => {
    const ws = await makeWorkspace();
    await db.insert(billingOpenCheckouts).values({ workspaceId: ws, checkoutId: await checkout(ws) });
    await db.delete(workspaces).where(eq(workspaces.id, ws));
    expect([await openOf(ws), await rowsOf(ws)]).toEqual([[], []]);
  });
});
