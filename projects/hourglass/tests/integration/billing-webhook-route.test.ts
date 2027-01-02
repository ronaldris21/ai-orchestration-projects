// CLK-457: POST /api/billing/webhook/[provider] and what /api/health says about it. The real handlers on their own
// database, with a stub provider. billing-stripe.test.ts does the same with the real adapter and settings.
import { eq, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { type BillingDb, type BillingDeps, type BillingEvent, checkInbox, handleDue, inboxNumbers, type Provider, ProviderError, watchBilling } from "@/server/billing";
import { createMigratedThrowawayDb, type ThrowawayDb } from "../../scripts/lib/db";

const held = vi.hoisted(() => ({ deps: null as unknown, later: [] as (() => Promise<void>)[] }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<void>) => void held.later.push(run) }));
vi.mock("@/server/plan", () => ({ billing: () => held.deps }));
vi.mock("@/db/client", () => ({ pingDatabase: async () => {} }));

const { POST } = await import("@/app/api/billing/webhook/[provider]/route");
const { GET } = await import("@/app/api/health/route");

const { billingEvents } = schema;
const MAX = 256 * 1024;
let own: ThrowawayDb;
let sql: postgres.Sql;
let db: ReturnType<typeof drizzle<typeof schema>>;
beforeAll(async () => {
  own = await createMigratedThrowawayDb("ci");
  sql = postgres(own.url, { max: 4, onnotice: () => {} });
  db = drizzle(sql, { schema });
});
afterAll(async () => {
  await sql?.end();
  await own?.drop();
});

let log: BillingEvent[];
let asked: string[];
let read: Uint8Array[];
const unused = () => {
  throw new Error("not a part of this test");
};
const provider: Provider = {
  id: "test",
  sellerOfRecord: "us",
  priceId: unused,
  priceKey: unused,
  startCheckout: unused,
  closeCheckout: unused,
  openPortal: unused,
  listSubscriptions: unused,
  setSeats: unused,
  stopRenewal: unused,
  async getSubscription(id) {
    asked.push(id);
    throw new ProviderError("http-503");
  },
  readWebhook(body, headers) {
    read.push(body);
    if (headers.get("signature") !== "good") return null;
    if (headers.get("shape") === "new") throw new ProviderError("bad-answer");
    return { eventId: "evt_1", type: "subscription.updated", occurredAt: null, subscriptionId: "sub_1" };
  },
};
const noQuery = new Proxy({} as BillingDb, { get: unused });
const use = (over: Partial<BillingDeps> = {}): BillingDeps => {
  const deps: BillingDeps = { db, provider, now: () => new Date(), log: (e) => void log.push(e), ...over };
  held.deps = deps;
  return deps;
};
beforeEach(async () => {
  [log, asked, read, held.later] = [[], [], [], []];
  await db.delete(billingEvents);
  use();
});

const post = (o: { to?: string; body?: BodyInit; headers?: Record<string, string> } = {}) =>
  POST(
    new Request("https://app.test/api/billing/webhook/x", { method: "POST", body: o.body ?? "{}", headers: { signature: "good", ...o.headers }, ...{ duplex: "half" } }),
    { params: Promise.resolve({ provider: o.to ?? "test" }) },
  );
/** A body that says when somebody starts to read it. */
const watched = () => {
  const pull = vi.fn((c: ReadableStreamDefaultController) => c.close());
  return { pull, body: new ReadableStream({ pull }, { highWaterMark: 0 }) };
};
const stored = () => db.select().from(billingEvents);

describe("the webhook address", () => {
  it("stores a signed event, answers 200, and asks the provider only after the answer", async () => {
    const res = await post();
    expect([res.status, await res.text(), res.headers.get("cache-control")]).toEqual([200, "", "no-store"]);
    expect(await stored()).toHaveLength(1);
    expect(asked).toEqual([]);
    for (const run of held.later) await run();
    expect(asked).toEqual(["sub_1"]);
    expect(log).toEqual([expect.objectContaining({ evt: "billing_retry", code: "http-503" })]);
  });

  it("answers 200 to a repeat, and starts no more work", async () => {
    await post();
    expect((await post()).status).toBe(200);
    expect(await stored()).toHaveLength(1);
    expect(held.later).toHaveLength(1);
  });

  it("answers 400 to an unsigned event, without a query", async () => {
    use({ db: noQuery });
    const res = await post({ headers: { signature: "bad" } });
    expect([res.status, await res.text()]).toEqual([400, ""]);
    expect(held.later).toEqual([]);
  });

  it.each([
    ["billing is off", () => void (held.deps = null), "test"],
    ["another provider is configured", () => void use({ db: noQuery }), "stripe"],
  ])("answers 404 when %s, and reads nothing", async (_, prepare, to) => {
    prepare();
    const { pull, body } = watched();
    expect((await post({ to, body })).status).toBe(404);
    expect(pull).not.toHaveBeenCalled();
  });

  it("answers 500 when the database fails, so that the provider sends it again", async () => {
    const nowhere = postgres("postgres://nobody@127.0.0.1:1/none", { max: 1, connect_timeout: 1 });
    use({ db: drizzle(nowhere, { schema }) });
    expect((await post()).status).toBe(500);
    await nowhere.end();
    expect(log).toEqual([{ evt: "billing_failed", provider: "test", step: "receive", code: expect.any(String) }]);
    use();
    expect((await post()).status).toBe(200);
    expect(await stored()).toHaveLength(1);
  });

  it("answers 500 to a signed event in a shape we don't know, and says so", async () => {
    expect((await post({ headers: { shape: "new" } })).status).toBe(500);
    expect(log).toEqual([{ evt: "billing_failed", provider: "test", step: "receive", code: "bad-answer" }]);
    expect(await stored()).toEqual([]);
  });

  it("a failure after the answer is logged, and throws nothing", async () => {
    const deps = use();
    await post();
    Object.assign(deps, { db: noQuery }); // the database goes away between the two
    await held.later[0]!();
    expect(log.at(-1)).toEqual({ evt: "billing_failed", provider: "test", step: "after", code: "internal" });
  });
});

describe("the size of a body", () => {
  it("is at most 256 KB, and its bytes are kept as they came", async () => {
    const bytes = new Uint8Array(MAX).fill(0xff);
    expect((await post({ body: bytes })).status).toBe(200);
    expect(Buffer.from(read[0]!).equals(bytes)).toBe(true);
  });

  it("is refused by its declared length before anything is read", async () => {
    const { pull, body } = watched();
    expect((await post({ body, headers: { "content-length": String(MAX + 1) } })).status).toBe(413);
    expect(pull).not.toHaveBeenCalled();
  });

  it("is refused as soon as more has arrived, without a declared length", async () => {
    let sent = 0;
    const body = new ReadableStream({
      pull(c) {
        if (sent >= 2 * MAX) return c.close();
        sent += 65_536;
        c.enqueue(new Uint8Array(65_536));
      },
    });
    expect((await post({ body })).status).toBe(413);
    expect(sent).toBeLessThanOrEqual(MAX + 3 * 65_536);
    expect(read).toEqual([]);
  });

  it("a sender that goes away in the middle is no failure of ours", async () => {
    const body = new ReadableStream({ pull: (c) => c.error(new Error("gone")) });
    expect((await post({ body })).status).toBe(413);
    expect(log).toEqual([]);
  });
});

describe("/api/health", () => {
  const numbers = (deps: BillingDeps) => checkInbox(() => inboxNumbers(deps), deps.log);
  const health = async () => {
    const res = await GET();
    const body = await res.json();
    return { status: res.status, keys: Object.keys(body).sort(), billing: body.billing };
  };
  const answer = (ok: boolean) => ({ status: 200, keys: ["billing", "db", "email", "env", "signIn", "status", "tombstonePurge", "version", "workspacePurge"], billing: { ok } });
  // Long due: the database compares with its own clock, which can be a little behind this one.
  const row = () => ({ provider: "test", type: "t", receivedAt: new Date(0), dueAt: new Date(0) });
  afterEach(() => void Reflect.deleteProperty(globalThis, Symbol.for("billing.attention")));

  it("says only that billing is all right, and the counts go to the log", async () => {
    expect(await health()).toEqual(answer(true)); // off
    const deps = use({ provider: { ...provider, getSubscription: async (id) => (id === "sub_gone" ? null : Promise.reject(new ProviderError("timeout"))) } });
    watchBilling(true);
    await db.insert(billingEvents).values([
      { ...row(), eventId: "evt_old", outcome: "gave_up", finishedAt: new Date(Date.now() - 25 * 3_600_000) },
      { ...row(), eventId: "evt_other", provider: "other", outcome: "gave_up", finishedAt: new Date() },
    ]);
    await numbers(deps);
    expect(await health()).toEqual(answer(true));

    await post();
    for (let i = 0; i < 10; i++) {
      await handleDue(deps, { max: 1 });
      await db.update(billingEvents).set({ dueAt: dsql`now()` }).where(eq(billingEvents.eventId, "evt_1"));
    }
    await db.insert(billingEvents).values({ ...row(), eventId: "evt_gone", subscriptionId: "sub_gone" });
    await handleDue(deps, { max: 1 });
    await db.insert(billingEvents).values({ ...row(), eventId: "evt_late", subscriptionId: "sub_1", dueAt: dsql`now() - interval '90 seconds'` as unknown as Date });
    expect(log.filter((e) => e.evt === "billing_gave_up")).toHaveLength(1);
    await numbers(deps);
    expect(await health()).toEqual(answer(false));
    expect(log.at(-1)).toEqual({ evt: "billing_attention", gaveUpLastDay: 1, unassignedLastDay: 1, oldestDueSeconds: expect.any(Number) });
    expect(log.at(-1)!.oldestDueSeconds).toBeGreaterThanOrEqual(90);
  });

  it("stays 200 when the numbers can't be read", async () => {
    await numbers(use({ db: noQuery })).catch(() => {});
    expect(await health()).toEqual(answer(false));
  });
});
