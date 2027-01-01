// CLK-457: what the payment provider tells us is stored once and handled later, and only its answer to our question
// changes our copy. `handleDue` takes any waiting event, so this file has its own database. No sleeps: time passes by
// moving an event's date, and every race is held open by a lock or by an answer that waits.
import { eq, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { type BillingDb, type BillingDeps, type BillingEvent, handleDue, type Provider, ProviderError, type ProviderSubscription, receiveWebhook, syncSubscription } from "@/server/billing";
import { createMigratedThrowawayDb, type ThrowawayDb } from "../../scripts/lib/db";
import { untilBlockedBy } from "./helpers/barrier";

const { billingCheckouts, billingEvents, billingSubscriptions, workspaces } = schema;
const CANARY = "canary7f3a";

let own: ThrowawayDb;
let sql: postgres.Sql;
let db: ReturnType<typeof drizzle<typeof schema>>;
beforeAll(async () => {
  own = await createMigratedThrowawayDb("ci");
  // A statement that waits for another worker's row fails fast instead of hanging the test.
  sql = postgres(own.url, { max: 8, onnotice: () => {}, connection: { lock_timeout: 5_000 } });
  db = drizzle(sql, { schema });
});
afterAll(async () => {
  await sql?.end();
  await own?.drop();
});

type Answer = ProviderSubscription | null | Error;
let answers: Map<string, Answer>;
let asked: string[];
let log: BillingEvent[];
let clock: Date;
beforeEach(async () => {
  await db.delete(billingEvents);
  [answers, asked, log] = [new Map(), [], []];
  clock = new Date("2031-05-01T00:00:00Z");
});

const unused = () => {
  throw new Error("not a part of this test");
};
/** A provider that answers what `answers` says at that moment. An event is signed when its header says so. */
const provider: Provider = {
  id: "test",
  sellerOfRecord: "us",
  priceId: unused,
  priceKey: (id) => (id === "price_1" ? "team_monthly" : null),
  startCheckout: unused,
  closeCheckout: unused,
  openPortal: unused,
  listSubscriptions: unused,
  setSeats: unused,
  stopRenewal: unused,
  async getSubscription(id) {
    asked.push(id);
    const answer = answers.get(id) ?? null;
    if (answer instanceof Error) throw answer;
    return answer;
  },
  readWebhook(body, headers) {
    if (headers.get("signature") !== "good") return null;
    const event = JSON.parse(new TextDecoder().decode(body)) as { id: string; type: string; subscription: string | null };
    if (!event.id) throw new ProviderError("bad-answer");
    return { eventId: event.id, type: event.type, occurredAt: new Date("2031-04-30T23:59:59Z"), subscriptionId: event.subscription };
  },
};
const deps = (over: Partial<BillingDeps> = {}): BillingDeps => ({ db, provider, now: () => clock, log: (e) => void log.push(e), ...over });
const asking = (getSubscription: Provider["getSubscription"]) => deps({ provider: { ...provider, getSubscription } });

let made = 0;
const id = (prefix: string) => `${prefix}_${++made}`;
const answer = (over: Partial<ProviderSubscription> = {}): ProviderSubscription => ({
  externalId: id("sub"), customerId: `cus_${CANARY}`, priceId: "price_1", reference: null, status: "active", seats: 3,
  unitAmountMinor: 731_731, currency: "USD", interval: "month",
  trialEnd: null, periodEnd: new Date("2031-06-01T00:00:00Z"), cancelAt: null, endedAt: null, createdAt: new Date("2031-05-01T00:00:00Z"), ...over,
});
async function makeWorkspace(): Promise<string> {
  const [row] = await db.insert(workspaces).values({ name: "Acme" }).returning({ id: workspaces.id });
  return row!.id;
}
async function checkout(workspaceId: string, by = "test"): Promise<string> {
  const [row] = await db
    .insert(billingCheckouts)
    .values({ workspaceId, provider: by, priceKey: "team_monthly", seats: 3, trialDays: 0, expiresAt: new Date() })
    .returning({ id: billingCheckouts.id });
  return row!.id;
}
/** A subscription the provider knows, bought for a new workspace. */
async function bought(over: Partial<ProviderSubscription> = {}): Promise<ProviderSubscription & { workspaceId: string }> {
  const workspaceId = await makeWorkspace();
  const sub = answer({ reference: await checkout(workspaceId), ...over });
  answers.set(sub.externalId, sub);
  return { ...sub, workspaceId };
}
const send = (eventId: string, subscription: string | null, o: { type?: string; signature?: string; on?: BillingDeps } = {}) =>
  receiveWebhook(
    o.on ?? deps(),
    new TextEncoder().encode(JSON.stringify({ id: eventId, type: o.type ?? "subscription.updated", subscription, email: `${CANARY}@example.test` })),
    new Headers({ signature: o.signature ?? "good" }),
  );
const event = async (eventId: string) => (await db.select().from(billingEvents).where(eq(billingEvents.eventId, eventId)))[0];
const copy = async (externalId: string) => (await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.externalId, externalId)))[0];
const secondsLeft = async (eventId: string) => Number((await sql<{ s: string }[]>`select extract(epoch from due_at - now()) as s from billing_events where event_id = ${eventId}`)[0]!.s);
const makeDue = (eventId: string) => db.update(billingEvents).set({ dueAt: dsql`now()` }).where(eq(billingEvents.eventId, eventId));
const kinds = () => log.map((e) => e.evt);

/** Gives this answer when told to. `arrived` is the moment the question was asked. */
function held(answer: Answer) {
  const arrived = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const on = asking(async () => {
    arrived.resolve();
    await gate.promise;
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return { on, arrived: arrived.promise, answer: gate.resolve };
}

describe("an event that arrives", () => {
  it("S3: is stored by its id, without its content, and asks nothing yet", async () => {
    expect(await send("evt_s3", "sub_s3")).toBe("stored");
    expect(await event("evt_s3")).toEqual({
      provider: "test", eventId: "evt_s3", type: "subscription.updated", subscriptionId: "sub_s3", occurredAt: new Date("2031-04-30T23:59:59Z"),
      receivedAt: expect.any(Date), dueAt: expect.any(Date), attempts: 0, finishedAt: null, outcome: null,
    });
    expect(asked).toEqual([]);
  });

  it("S6: twice, also after it was handled, is one row and one question", async () => {
    const sub = await bought();
    expect(await send("evt_s6", sub.externalId)).toBe("stored");
    expect(await send("evt_s6", sub.externalId)).toBe("repeat");
    expect(await handleDue(deps(), { max: 5 })).toBe(1);
    expect(await send("evt_s6", sub.externalId)).toBe("repeat");
    expect(await handleDue(deps(), { max: 5 })).toBe(0);
    expect(asked).toEqual([sub.externalId]);
    expect(await event("evt_s6")).toMatchObject({ attempts: 1, outcome: "applied", finishedAt: expect.any(Date) });
  });

  it("S4: without a good signature is stored nowhere: 1,000 of them make no query and one line a minute", async () => {
    const noQuery = new Proxy({} as BillingDb, { get: unused });
    const flood = async (count: number) => {
      for (let i = 0; i < count; i++) expect(await send("evt_s4", "sub_1", { signature: "bad", on: deps({ db: noQuery }) })).toBe("unsigned");
    };
    await flood(1_000);
    expect(log).toEqual([{ evt: "billing_unsigned", provider: "test", count: 1 }]);
    clock = new Date(clock.getTime() + 60_000);
    await flood(1);
    expect(log.slice(1)).toEqual([{ evt: "billing_unsigned", provider: "test", count: 1_000 }]);
    expect(await event("evt_s4")).toBeUndefined();
  });

  it("signed, but not in a shape we know, is an error, so that the provider sends it again", async () => {
    await expect(send("", "sub_1")).rejects.toMatchObject({ code: "bad-answer" });
    expect(await db.select().from(billingEvents)).toEqual([]);
  });

  it("with a very long type is stored with the start of it", async () => {
    expect(await send("evt_long", "sub_1", { type: "t".repeat(300) })).toBe("stored");
    expect((await event("evt_long"))?.type).toBe("t".repeat(100));
  });

  it("about something else than a subscription is finished at once", async () => {
    expect(await send("evt_other", null)).toBe("stored");
    expect(await event("evt_other")).toMatchObject({ outcome: "ignored", finishedAt: expect.any(Date), attempts: 0 });
    expect(await handleDue(deps(), { max: 5 })).toBe(0);
  });
});

describe("S7: the order of the events doesn't matter", () => {
  it.each([
    ["created", "updated", "deleted"],
    ["created", "deleted", "updated"],
    ["updated", "created", "deleted"],
    ["updated", "deleted", "created"],
    ["deleted", "created", "updated"],
    ["deleted", "updated", "created"],
  ])("%s, %s, %s", async (...order) => {
    const sub = await bought({ status: "trialing" });
    const ended = { ...sub, status: "canceled" as const, seats: 5, endedAt: new Date("2031-05-20T00:00:00Z") };
    // The provider has moved on by the time it is asked: each question sees a later state, whatever the event says.
    const states = [sub, { ...sub, seats: 5 }, ended];
    for (const [i, type] of order.entries()) {
      answers.set(sub.externalId, states[i]!);
      await send(`evt_${type}_${sub.externalId}`, sub.externalId, { type });
      await handleDue(deps(), { max: 5 });
    }
    expect(await copy(sub.externalId)).toMatchObject({ workspaceId: sub.workspaceId, status: "canceled", seats: 5, endedAt: ended.endedAt });
    expect(asked).toHaveLength(3);
  });
});

describe("one question to the provider", () => {
  it("S8: an answer that comes back after a later question's changes nothing", async () => {
    const sub = await bought();
    const slow = held(sub);
    const first = syncSubscription(slow.on, sub.externalId);
    await slow.arrived;
    answers.set(sub.externalId, { ...sub, status: "canceled" });
    expect(await syncSubscription(deps(), sub.externalId)).toBe("applied");
    slow.answer();
    expect(await first).toBe("stale");
    expect((await copy(sub.externalId))?.status).toBe("canceled");
  });

  it("is asked with no transaction open", async () => {
    const sub = await bought();
    await send("evt_tx", sub.externalId);
    let open: string[] = ["never asked"];
    const on = asking(async () => {
      const rows = await sql<{ state: string }[]>`select state from pg_stat_activity where datname = current_database() and backend_type = 'client backend' and pid <> pg_backend_pid() and xact_start is not null`;
      open = rows.map((r) => r.state);
      return sub;
    });
    await handleDue(on, { max: 1 });
    expect(open).toEqual([]);
    expect((await event("evt_tx"))?.outcome).toBe("applied");
  });

  it("keeps a price we don't know, and says so while it can be charged", async () => {
    const sub = await bought({ priceId: "price_new" });
    expect(await syncSubscription(deps(), sub.externalId)).toBe("applied");
    expect(await copy(sub.externalId)).toMatchObject({ workspaceId: sub.workspaceId, priceKey: null, status: "active" });
    expect(kinds()).toEqual(["billing_unknown_price", "billing_synced"]);
    answers.set(sub.externalId, { ...sub, status: "canceled" });
    await syncSubscription(deps(), sub.externalId);
    expect(kinds().slice(2)).toEqual(["billing_synced"]);
  });
});

describe("S23: whose subscription it is", () => {
  const notOurs: [string, string, () => Promise<string | null>][] = [
    ["no reference", "no-reference", async () => null],
    ["an empty one", "no-reference", async () => ""],
    ["one that is no id of ours", "no-reference", async () => "'; drop table workspaces; --"],
    ["a made-up id", "unknown-reference", async () => crypto.randomUUID()],
    ["the id of a workspace", "unknown-reference", makeWorkspace],
    ["a purchase at another provider", "unknown-reference", async () => checkout(await makeWorkspace(), "other")],
  ];
  it.each(notOurs)("%s: nothing changes, and it is logged", async (_, code, reference) => {
    const sub = answer({ reference: await reference() });
    answers.set(sub.externalId, sub);
    const eventId = id("evt");
    await send(eventId, sub.externalId);
    await handleDue(deps(), { max: 5 });
    expect(await copy(sub.externalId)).toBeUndefined();
    expect((await event(eventId))?.outcome).toBe("unknown_subscription");
    expect(log).toEqual([{ evt: "billing_unknown_subscription", provider: "test", eventId, attempts: 1, subscriptionId: sub.externalId, code }]);
  });

  it("a subscription we have never moves, whatever its reference says now", async () => {
    const sub = await bought();
    await syncSubscription(deps(), sub.externalId);
    for (const reference of [await checkout(await makeWorkspace()), crypto.randomUUID(), null]) {
      answers.set(sub.externalId, { ...sub, reference, seats: ++made });
      expect(await syncSubscription(deps(), sub.externalId)).toBe("applied");
      expect(await copy(sub.externalId)).toMatchObject({ workspaceId: sub.workspaceId, seats: made });
    }
  });

  it("the provider doesn't know it (a wrong key says the same): an active copy stays as it is", async () => {
    const sub = await bought();
    await syncSubscription(deps(), sub.externalId);
    const before = await copy(sub.externalId);
    answers.delete(sub.externalId);
    await send("evt_404", sub.externalId);
    await handleDue(deps(), { max: 5 });
    expect(await copy(sub.externalId)).toEqual(before);
    expect((await event("evt_404"))?.outcome).toBe("unknown_subscription");
    expect(log.at(-1)).toMatchObject({ evt: "billing_unknown_subscription", code: "not-found", subscriptionId: sub.externalId });
  });

  it("the workspace is purged while its first answer is being saved: it is tried again, and then belongs to nobody", async () => {
    const sub = await bought();
    await send("evt_purged", sub.externalId);
    let handling: Promise<number> | undefined;
    await db.transaction(async (tx) => {
      await tx.delete(workspaces).where(eq(workspaces.id, sub.workspaceId));
      const me = [...(await tx.execute<{ pid: number }>("select pg_backend_pid() as pid"))][0]!;
      handling = handleDue(deps(), { max: 1 });
      handling.catch(() => {}); // awaited below
      await untilBlockedBy(sql, me.pid, 1);
    });
    expect(await handling).toBe(1);
    expect(log).toEqual([expect.objectContaining({ evt: "billing_retry", eventId: "evt_purged", code: "sqlstate-23503", attempts: 1 })]);
    await makeDue("evt_purged");
    await handleDue(deps(), { max: 1 });
    expect(await event("evt_purged")).toMatchObject({ outcome: "unknown_subscription", attempts: 2 });
  });

  it("outlives its workspace and is still updated", async () => {
    const sub = await bought();
    await syncSubscription(deps(), sub.externalId);
    await db.delete(workspaces).where(eq(workspaces.id, sub.workspaceId));
    answers.set(sub.externalId, { ...sub, status: "canceled" });
    expect(await syncSubscription(deps(), sub.externalId)).toBe("applied");
    expect(await copy(sub.externalId)).toMatchObject({ workspaceId: null, status: "canceled" });
  });
});

describe("S14: the provider is down", () => {
  const MINUTE = 60;
  const WAITS = [1, 5, 15, 60, 180, 180, 180, 180, 180].map((m) => m * MINUTE);

  it("waits longer each time, gives up after ten tries, and a resend starts again", async () => {
    const sub = await bought();
    await syncSubscription(deps(), sub.externalId);
    const before = await copy(sub.externalId);
    log = [];
    answers.set(sub.externalId, new ProviderError("http-503"));
    await send("evt_down", sub.externalId);
    for (const [i, wait] of WAITS.entries()) {
      expect(await handleDue(deps(), { max: 5 })).toBe(1);
      const left = await secondsLeft("evt_down");
      expect(left).toBeGreaterThan(wait - 30);
      expect(left).toBeLessThanOrEqual(wait);
      expect(log.at(-1)).toMatchObject({ evt: "billing_retry", code: "http-503", attempts: i + 1 });
      expect(await handleDue(deps(), { max: 5 })).toBe(0);
      await makeDue("evt_down");
    }
    await handleDue(deps(), { max: 5 });
    expect(await event("evt_down")).toMatchObject({ outcome: "gave_up", attempts: 10 });
    expect(kinds().filter((k) => k === "billing_gave_up")).toHaveLength(1);
    expect(log.at(-1)).toMatchObject({ evt: "billing_gave_up", eventId: "evt_down", subscriptionId: sub.externalId, attempts: 10, code: "http-503" });
    expect(await copy(sub.externalId)).toEqual(before);

    answers.set(sub.externalId, { ...sub, seats: 4 });
    expect(await send("evt_down", sub.externalId)).toBe("stored");
    await handleDue(deps(), { max: 5 });
    expect(await event("evt_down")).toMatchObject({ outcome: "applied", attempts: 1 });
    expect((await copy(sub.externalId))?.seats).toBe(4);
  });

  it("one event that fails doesn't stop the next", async () => {
    const [bad, good] = [await bought(), await bought()];
    answers.set(bad.externalId, Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    await send("evt_bad", bad.externalId);
    await send("evt_good", good.externalId);
    expect(await handleDue(deps(), { max: 5 })).toBe(2);
    expect((await event("evt_bad"))?.outcome).toBeNull();
    expect((await event("evt_good"))?.outcome).toBe("applied");
    expect(log[0]).toMatchObject({ evt: "billing_retry", eventId: "evt_bad", code: "internal" }); // five capitals, and not the database's
  });

  it("a first answer that was a wrong key's \"doesn't exist\" can be sent again", async () => {
    const sub = await bought();
    answers.delete(sub.externalId);
    await send("evt_key", sub.externalId);
    await handleDue(deps(), { max: 5 });
    answers.set(sub.externalId, sub);
    expect(await send("evt_key", sub.externalId)).toBe("stored");
    await handleDue(deps(), { max: 5 });
    expect(await copy(sub.externalId)).toMatchObject({ workspaceId: sub.workspaceId, status: "active" });
  });
});

it("an event of another provider is left alone", async () => {
  await db.insert(billingEvents).values({ provider: "other", eventId: "evt_other_provider", type: "t", subscriptionId: "sub_1", receivedAt: new Date(), dueAt: dsql`now() - interval '1 hour'` as unknown as Date });
  const before = await event("evt_other_provider");
  expect(await handleDue(deps(), { max: 5 })).toBe(0);
  expect(asked).toEqual([]);
  expect(await event("evt_other_provider")).toEqual(before);
});

describe("S9: two processes", () => {
  it("handle 20 events, each settled once", async () => {
    const subs = [];
    for (let i = 0; i < 20; i++) {
      const sub = await bought();
      subs.push(sub.externalId);
      await send(`evt_s9_${i}`, sub.externalId);
    }
    // Neither answer comes before both have asked, so the two really run side by side.
    const both = Promise.withResolvers<void>();
    let waiting = 0;
    const on = asking(async (externalId) => {
      if (++waiting === 2) both.resolve();
      await both.promise;
      return provider.getSubscription(externalId);
    });
    const taken = await Promise.all([handleDue(on, { max: 20 }), handleDue(on, { max: 20 })]);
    expect(taken[0]! + taken[1]!).toBe(20);
    expect(asked.sort()).toEqual(subs.sort());
    expect(kinds()).toEqual(Array.from({ length: 20 }, () => "billing_synced"));
    const rows = await db.select({ attempts: billingEvents.attempts, outcome: billingEvents.outcome }).from(billingEvents);
    expect(rows).toEqual(Array.from({ length: 20 }, () => ({ attempts: 1, outcome: "applied" })));
  });

  it("an event another process is taking is passed over, not waited for", async () => {
    const [first, second] = [await bought(), await bought()];
    await send("evt_taken", first.externalId);
    await send("evt_free", second.externalId);
    await sql`update billing_events set due_at = now() - interval '1 minute' where event_id = 'evt_taken'`;
    await db.transaction(async (tx) => {
      await tx.select().from(billingEvents).where(eq(billingEvents.eventId, "evt_taken")).for("update");
      expect(await handleDue(deps(), { max: 1 })).toBe(1);
    });
    expect(asked).toEqual([second.externalId]);
  });

  it("a process that stopped in the middle: after two minutes another takes the event, and the late one settles nothing", async () => {
    const sub = await bought();
    await send("evt_crash", sub.externalId);
    const slow = held(sub);
    const late = handleDue(slow.on, { max: 1 });
    await slow.arrived;
    expect(await handleDue(deps(), { max: 1 })).toBe(0);
    expect(await secondsLeft("evt_crash")).toBeGreaterThan(90);
    expect(await secondsLeft("evt_crash")).toBeLessThanOrEqual(120);
    await makeDue("evt_crash");
    answers.set(sub.externalId, new ProviderError("timeout"));
    expect(await handleDue(deps(), { max: 1 })).toBe(1);
    slow.answer();
    await late;
    expect(await event("evt_crash")).toMatchObject({ attempts: 2, outcome: null });
  });

  it.each(["before", "after"])("one that wakes up after its event was sent again settles nothing, %s the new try has failed", async (when) => {
    const sub = await bought();
    const eventId = id("evt");
    await send(eventId, sub.externalId);
    const stalled = held(null);
    const late = handleDue(stalled.on, { max: 1 });
    await stalled.arrived;
    await makeDue(eventId);
    answers.delete(sub.externalId); // a wrong key
    await handleDue(deps(), { max: 1 });
    expect((await event(eventId))?.outcome).toBe("unknown_subscription");

    expect(await send(eventId, sub.externalId)).toBe("stored");
    const retry = held(new ProviderError("http-503"));
    const second = handleDue(retry.on, { max: 1 }); // its first try again, like the one that stalled
    await retry.arrived;
    const wake = async () => (stalled.answer(), await late);
    const fail = async () => (retry.answer(), await second);
    for (const step of when === "before" ? [wake, fail] : [fail, wake]) await step();

    expect(await event(eventId)).toMatchObject({ attempts: 1, outcome: null });
    expect(log.filter((e) => e.evt === "billing_retry")).toEqual([expect.objectContaining({ eventId, attempts: 1, code: "http-503" })]);
    answers.set(sub.externalId, sub);
    await makeDue(eventId);
    await handleDue(deps(), { max: 1 });
    expect(await copy(sub.externalId)).toMatchObject({ workspaceId: sub.workspaceId, status: "active" });
  });
});

it("S27: no amount, customer, reference, address or foreign words in what is logged", async () => {
  const sub = await bought();
  await send("evt_log1", sub.externalId);
  await handleDue(deps(), { max: 1 });
  const words = Object.assign(new Error(`No such customer: ${CANARY}`), { code: CANARY, cause: new Error(CANARY) });
  answers.set(sub.externalId, words);
  await send("evt_log2", sub.externalId);
  await handleDue(deps(), { max: 1 });
  const foreign = answer({ reference: `${CANARY}@example.test` });
  answers.set(foreign.externalId, foreign);
  await send("evt_log3", foreign.externalId);
  await handleDue(deps(), { max: 1 });
  expect(log).toEqual([
    { evt: "billing_synced", provider: "test", eventId: "evt_log1", attempts: 1, subscriptionId: sub.externalId, workspaceId: sub.workspaceId, status: "active", ms: expect.any(Number) },
    { evt: "billing_retry", provider: "test", eventId: "evt_log2", attempts: 1, subscriptionId: sub.externalId, code: "internal", ms: expect.any(Number) },
    { evt: "billing_unknown_subscription", provider: "test", eventId: "evt_log3", attempts: 1, subscriptionId: foreign.externalId, code: "no-reference" },
  ]);
  const text = JSON.stringify(log);
  for (const secret of [CANARY, "731731", sub.reference!]) expect(text).not.toContain(secret);
});
