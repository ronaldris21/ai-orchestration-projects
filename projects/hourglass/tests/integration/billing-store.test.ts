// CLK-456: our copy of a provider's subscriptions. The order of the answers never matters, a subscription never changes
// workspace, and the tables hold nothing about a person. On its own migrated database, because one test starts it
// before the billing migration.
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { saveSubscription, subscriptionsOf, takeTicket, type ProviderSubscription } from "@/server/billing";
import { memberLimit, workspacePlan } from "@/server/plan";
import { createThrowawayDb, MIGRATIONS_DIR, runMigrations, type ThrowawayDb } from "../../scripts/lib/db";
import { untilBlockedBy } from "./helpers/barrier";
import { beforeMigration } from "./helpers/migration-fixture";

const { billingCheckouts, billingEvents, billingSubscriptions, workspaces } = schema;
const OLD_CUSTOMER = { name: "Here before billing", createdAt: new Date("2026-12-05T08:00:00Z") };

let own: ThrowawayDb;
let sql: postgres.Sql;
let db: ReturnType<typeof drizzle<typeof schema>>;
let oldWorkspace: string;

beforeAll(async () => {
  own = await createThrowawayDb("ci");
  sql = postgres(own.url, { max: 6, onnotice: () => {} });
  db = drizzle(sql, { schema });
  const before = beforeMigration(MIGRATIONS_DIR, /_billing$/);
  try {
    await runMigrations(own.url, { migrationsFolder: before.dir });
  } finally {
    before.remove();
  }
  const [row] = await sql<{ id: string }[]>`insert into workspaces (name, created_at) values (${OLD_CUSTOMER.name}, ${OLD_CUSTOMER.createdAt.toISOString()}::timestamptz) returning id`;
  oldWorkspace = row!.id;
  expect((await sql`select to_regclass('billing_subscriptions') as t`)[0]!.t).toBeNull();
  await runMigrations(own.url);
});
afterAll(async () => {
  await sql?.end();
  await own?.drop();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function makeWorkspace(createdAt = new Date()): Promise<string> {
  const [row] = await db.insert(workspaces).values({ name: "Acme", createdAt }).returning({ id: workspaces.id });
  return row!.id;
}

let made = 0;
const answer = (over: Partial<ProviderSubscription> = {}): ProviderSubscription => ({
  externalId: `sub_${++made}`, customerId: "cus_1", priceId: "price_1", reference: null, status: "active", seats: 3,
  unitAmountMinor: 500, currency: "USD", interval: "month",
  trialEnd: null, periodEnd: new Date("2031-06-01T00:00:00Z"), cancelAt: null, endedAt: null, createdAt: new Date("2031-05-01T00:00:00Z"), ...over,
});
const save = async (sub: ProviderSubscription, workspaceId: string | null, ticket?: bigint, on: Parameters<typeof saveSubscription>[0] = db) =>
  saveSubscription(on, { provider: "test", ticket: ticket ?? (await takeTicket(db)), workspaceId, priceKey: "team_monthly", sub });
const row = async (externalId: string) => (await db.select().from(billingSubscriptions).where(eq(billingSubscriptions.externalId, externalId)))[0];

describe("the order of the answers", () => {
  it("gives each question a higher number than the one before", async () => {
    const [a, b] = [await takeTicket(db), await takeTicket(db)];
    expect(b > a).toBe(true);
  });

  it("an older ticket arrives last, and changes nothing", async () => {
    const ws = await makeWorkspace();
    const first = answer();
    const second = { ...first, status: "canceled" as const, seats: 9, customerId: "cus_2", endedAt: new Date("2031-05-10T00:00:00Z") };
    const [one, two] = [await takeTicket(db), await takeTicket(db)];

    expect(await save(first, ws, one)).toBe("saved");
    expect(await save(second, ws, two)).toBe("saved");
    const inOrder = await row(first.externalId);

    const other = { first: { ...first, externalId: "sub_swapped" }, second: { ...second, externalId: "sub_swapped" } };
    expect(await save(other.second, ws, two)).toBe("saved");
    expect(await save(other.first, ws, one)).toBe("stale");
    const swapped = await row("sub_swapped");

    expect({ ...swapped, externalId: "", syncedAt: null }).toEqual({ ...inOrder, externalId: "", syncedAt: null });
    expect(inOrder).toMatchObject({ status: "canceled", seats: 9, customerId: "cus_2", syncedSeq: two });
  });

  it("the same ticket twice is saved once", async () => {
    const ws = await makeWorkspace();
    const sub = answer();
    const ticket = await takeTicket(db);
    expect(await save(sub, ws, ticket)).toBe("saved");
    expect(await save({ ...sub, seats: 99 }, ws, ticket)).toBe("stale");
    expect((await row(sub.externalId))?.seats).toBe(3);
  });

  it.each([
    ["the newer one commits first", 1, 0],
    ["the older one commits first", 0, 1],
  ])("two at once, %s: the newer answer stays", async (_, holder, waiter) => {
    const ws = await makeWorkspace();
    const sub = answer();
    const tries = [
      { ticket: await takeTicket(db), sub: { ...sub, seats: 1 } },
      { ticket: await takeTicket(db), sub: { ...sub, seats: 2 } },
    ];
    let late: Promise<string> | undefined;
    await db.transaction(async (tx) => {
      expect(await save(tries[holder]!.sub, ws, tries[holder]!.ticket, tx)).toBe("saved");
      const me = [...(await tx.execute<{ pid: number }>("select pg_backend_pid() as pid"))][0]!;
      late = save(tries[waiter]!.sub, ws, tries[waiter]!.ticket);
      late.catch(() => {}); // awaited below
      await untilBlockedBy(sql, me.pid, 1);
    });
    expect(await late).toBe(waiter === 1 ? "saved" : "stale");
    expect((await row(sub.externalId))?.seats).toBe(2);
  });
});

describe("whose subscription it is", () => {
  it("the same subscription with another workspace stays where it was", async () => {
    const [mine, theirs] = [await makeWorkspace(), await makeWorkspace()];
    const sub = answer();
    await save(sub, mine);
    expect(await save({ ...sub, seats: 7 }, theirs)).toBe("saved");
    expect(await row(sub.externalId)).toMatchObject({ workspaceId: mine, seats: 7 });
    expect(await subscriptionsOf(db, theirs)).toEqual([]);
  });

  it("outlives its workspace, can still be updated, and belongs to nobody again", async () => {
    const [gone, other] = [await makeWorkspace(), await makeWorkspace()];
    const sub = answer();
    await save(sub, gone);
    await db.delete(workspaces).where(eq(workspaces.id, gone));
    expect(await save({ ...sub, status: "canceled" }, null)).toBe("saved");
    expect(await save({ ...sub, status: "canceled", seats: 4 }, other)).toBe("saved");
    expect(await row(sub.externalId)).toMatchObject({ workspaceId: null, status: "canceled", seats: 4 });
  });

  it("without a workspace, a new one isn't stored and a living one isn't touched", async () => {
    const ws = await makeWorkspace();
    const [unknown, known] = [answer(), answer()];
    expect(await save(unknown, null)).toBe("stale");
    expect(await row(unknown.externalId)).toBeUndefined();
    await save(known, ws);
    expect(await save({ ...known, seats: 8 }, null)).toBe("stale");
    expect(await row(known.externalId)).toMatchObject({ workspaceId: ws, seats: 3 });
  });
});

describe("since when a payment is late", () => {
  it("counts from the first time we hear it, until it is paid", async () => {
    const ws = await makeWorkspace();
    const sub = answer({ status: "past_due" });
    await save(sub, ws);
    const since = (await row(sub.externalId))?.pastDueSince;
    expect(since).toBeInstanceOf(Date);

    await save({ ...sub, seats: 4 }, ws);
    expect((await row(sub.externalId))?.pastDueSince).toEqual(since);

    await save({ ...sub, status: "active" }, ws);
    expect((await row(sub.externalId))?.pastDueSince).toBeNull();
    await save(sub, ws);
    expect((await row(sub.externalId))!.pastDueSince! > since!).toBe(true);
  });
});

it("reads back what was saved, for the plan", async () => {
  const ws = await makeWorkspace();
  const sub = answer({ status: "trialing", trialEnd: new Date("2031-05-15T00:00:00Z"), cancelAt: new Date("2031-05-15T00:00:00Z") });
  await save(sub, ws);
  const kept = Object.fromEntries(Object.entries(sub).filter(([name]) => name !== "priceId" && name !== "reference"));
  expect(await subscriptionsOf(db, ws)).toEqual([{ ...kept, provider: "test", priceKey: "team_monthly", pastDueSince: null }]);
});

describe("what the tables hold", () => {
  // A new column here needs a look at docs/security.md, "Billing": nothing about a card, a person or an event's content.
  it("is exactly this", async () => {
    const columns = await sql<{ t: string; c: string }[]>`
      select table_name as t, string_agg(column_name, ' ' order by ordinal_position) as c from information_schema.columns
      where table_schema = 'public' and table_name like 'billing\\_%' group by table_name order by table_name`;
    expect(Object.fromEntries(columns.map(({ t, c }) => [t, c]))).toEqual({
      billing_checkouts: "id workspace_id provider price_key seats trial_days external_id created_at expires_at",
      billing_events: "provider event_id type subscription_id occurred_at received_at due_at attempts finished_at outcome",
      billing_fake_records: "id kind data created_at",
      billing_open_checkouts: "workspace_id checkout_id",
      billing_subscriptions:
        "provider external_id workspace_id customer_id price_key status seats unit_amount_minor currency interval trial_end period_end cancel_at ended_at past_due_since synced_seq synced_at created_at seats_retry_at",
    });
  });

  it("goes with its workspace for a checkout", async () => {
    const ws = await makeWorkspace();
    await db.insert(billingCheckouts).values({ workspaceId: ws, provider: "test", priceKey: "k", seats: 1, trialDays: 0, expiresAt: new Date() });
    await db.delete(workspaces).where(eq(workspaces.id, ws));
    expect(await db.select().from(billingCheckouts).where(eq(billingCheckouts.workspaceId, ws))).toEqual([]);
  });

  const event = (over: Partial<typeof billingEvents.$inferInsert> = {}) =>
    db.insert(billingEvents).values({ provider: "test", eventId: `evt_${++made}`, type: "t", receivedAt: new Date(), dueAt: new Date(), ...over });
  it.each<[string, () => PromiseLike<unknown>]>([
    ["an event finished without an outcome", () => event({ finishedAt: new Date() })],
    ["an outcome before the end", () => event({ outcome: "applied" })],
    ["a type that could hide content", () => event({ type: "x".repeat(101) })],
    ["a currency that is no code", async () => save(answer({ currency: "usd" }), await makeWorkspace())],
    ["a negative amount", async () => save(answer({ unitAmountMinor: -1 }), await makeWorkspace())],
    ["negative seats", async () => save(answer({ seats: -1 }), await makeWorkspace())],
  ])("refuses %s", async (_, write) => {
    await expect(Promise.resolve(write())).rejects.toMatchObject({ cause: { code: "23514" } });
  });
});

describe("the plan of a workspace", () => {
  const plan = async (id: string) => {
    const { plan, source } = await workspacePlan(db, { id });
    return { plan: plan.key, source, maxMembers: plan.gives.maxMembers };
  };
  const EVERYTHING = { plan: "early", source: "legacy", maxMembers: null };
  const sellingSince = (day: string) => {
    vi.stubEnv("APP_ENV", "testing");
    vi.stubEnv("BILLING_PROVIDER", "fake");
    vi.stubEnv("BILLING_FAKE_STARTS_AT", day);
  };

  it("a workspace from before the migration keeps everything: billing off, on, and selling", async () => {
    vi.stubEnv("BILLING_PROVIDER", "");
    expect(await plan(oldWorkspace)).toEqual(EVERYTHING);
    sellingSince("");
    expect(await plan(oldWorkspace)).toEqual(EVERYTHING);
    sellingSince("2026-12-05T08:00:01Z");
    expect(await plan(oldWorkspace)).toEqual(EVERYTHING);
    const [row] = await db.select({ name: workspaces.name, createdAt: workspaces.createdAt }).from(workspaces).where(eq(workspaces.id, oldWorkspace));
    expect(row).toEqual(OLD_CUSTOMER);
  });

  it("a workspace made today keeps everything too, until a date is set", async () => {
    const ws = await makeWorkspace();
    sellingSince("");
    expect(await plan(ws)).toEqual(EVERYTHING);
  });

  it("once selling has started, a new one is on Free until it pays", async () => {
    sellingSince("2026-12-05T08:00:00Z");
    const ws = await makeWorkspace(new Date("2026-12-05T08:00:00Z"));
    expect(await plan(ws)).toEqual({ plan: "free", source: "free", maxMembers: 2 });
    await save(answer(), ws);
    expect(await plan(ws)).toEqual({ plan: "team", source: "paid", maxMembers: null });
  });

  it("an early customer's subscription is shown, and changes nothing else", async () => {
    sellingSince("2026-12-05T08:00:01Z");
    const sub = answer();
    await save(sub, oldWorkspace);
    expect(await plan(oldWorkspace)).toEqual(EVERYTHING);
    expect((await workspacePlan(db, { id: oldWorkspace })).subscription?.externalId).toBe(sub.externalId);
  });

  it("is an error for a workspace that is gone", async () => {
    sellingSince("2026-12-05T08:00:00Z");
    await expect(plan(crypto.randomUUID())).rejects.toThrow("no longer exists");
    await expect(memberLimit(db, crypto.randomUUID())).rejects.toThrow("no longer exists");
  });

  it("limits the people of a new one until it pays, also when asked in a transaction", async () => {
    sellingSince("2026-12-05T08:00:00Z");
    const ws = await makeWorkspace(new Date("2026-12-05T08:00:00Z"));
    expect(await db.transaction((tx) => memberLimit(tx, ws))).toBe(2);
    await save(answer(), ws);
    expect(await memberLimit(db, ws)).toBeNull();
  });

  it("an older workspace has no limit, also when its subscriptions can't be read", async () => {
    sellingSince("2026-12-05T08:00:01Z");
    const limits = await db.transaction(async (tx) => {
      await tx.execute("alter table billing_subscriptions rename to billing_subscriptions_gone");
      const limit = await memberLimit(tx, oldWorkspace);
      await expect(tx.transaction((inner) => workspacePlan(inner, { id: oldWorkspace }))).rejects.toThrow();
      await tx.execute("alter table billing_subscriptions_gone rename to billing_subscriptions");
      return limit;
    });
    expect(limits).toBeNull();
  });
});
