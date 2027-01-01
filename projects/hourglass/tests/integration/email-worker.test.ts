// CLK-452: the worker that sends what email-outbox.test.ts queues. It claims any waiting row, so this file has its own
// database. No sleeps: time passes by moving a row's dates, and each tick gets its own sender and clock.
import { eq, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { type EmailEvent, emailKeys, emailStatus, queueEmail, runEmailTick, type Sender, type SendResult, startEmailWorker, type WorkerDeps } from "@/server/email";
import { createMigratedThrowawayDb, type ThrowawayDb } from "../../scripts/lib/db";

const { emailOutbox } = schema;
let own: ThrowawayDb;
let sql: postgres.Sql;
let db: ReturnType<typeof drizzle<typeof schema>>;
beforeAll(async () => {
  own = await createMigratedThrowawayDb("ci");
  // A statement that waits for another worker's row fails fast instead of hanging the test.
  sql = postgres(own.url, { max: 8, onnotice: () => {}, connection: { lock_timeout: 2_000 } });
  db = drizzle(sql, { schema });
});
afterAll(async () => {
  await sql?.end();
  await own?.drop();
});

const keys = emailKeys("integration-test-secret-0123456789");
let events: EmailEvent[] = [];
let clock = Date.now();
beforeEach(async () => {
  events = [];
  await db.delete(emailOutbox);
});

const ok: SendResult = { ok: true, providerId: "msg_1" };
const refused = (status: number, retry: boolean): SendResult => ({ ok: false, retry, code: `http-${status}` });
type Overrides = Partial<Omit<WorkerDeps, "via">>;
const withSender = (sender: Sender, over: Overrides = {}): WorkerDeps => ({
  db,
  via: { transport: "http", sender, keys },
  log: (e) => events.push(e),
  failed: (e) => {
    throw e;
  },
  // A minute later each time, so that every tick also refreshes the numbers of the status.
  now: () => (clock += 60_000),
  ...over,
});
const tick = (sender: Sender, over?: Overrides) => runEmailTick(withSender(sender, over));

async function queue(name = "ana", expiresIn = 3_600_000): Promise<string> {
  const result = await queueEmail(
    db,
    { kind: "greeting", to: `canary-${name}@example.test`, content: { subject: "Canary", text: "canary-text", html: "<p>canary-html</p>" }, expiresAt: new Date(Date.now() + expiresIn) },
    { keys, on: true, limits: { perRecipientHour: 99, perRecipientDay: 99, perKindHour: 99 } },
  );
  if (!result.ok) throw new Error(result.reason);
  return result.id;
}
const row = async (id: string) => (await db.select().from(emailOutbox).where(eq(emailOutbox.id, id)))[0];
const makeDue = (id: string) => db.update(emailOutbox).set({ nextAttemptAt: dsql`now()` }).where(eq(emailOutbox.id, id));
const secondsLeft = async (id: string) => Number((await sql<{ s: string }[]>`select extract(epoch from next_attempt_at - now()) as s from email_outbox where id = ${id}`)[0]!.s);

/** A sender that reports its call and answers when told to. */
function heldSender() {
  const arrived = Promise.withResolvers<string>();
  const answer = Promise.withResolvers<SendResult>();
  const sender: Sender = (_e, { id }) => (arrived.resolve(id), answer.promise);
  return { sender, arrived: arrived.promise, answer: answer.resolve };
}

describe("sending", () => {
  it("sends a waiting message once, under its row id, and removes the content", async () => {
    const id = await queue();
    const sender = vi.fn<Sender>(async () => ok);
    await tick(sender);
    await tick(sender);
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sender.mock.calls[0]![0]).toMatchObject({ to: "canary-ana@example.test", text: "canary-text" });
    expect(sender.mock.calls[0]![1].id).toBe(id);
    expect(await row(id)).toMatchObject({ state: "sent", sealed: null, attempts: 1, providerId: "msg_1", failure: null });
    expect(events).toEqual([{ evt: "email_sent", id, kind: "greeting", attempts: 1, code: null, ms: expect.any(Number) }]);
  });

  it("tries again after a refusal that can pass, and waits longer each time", async () => {
    const id = await queue();
    const answers = [refused(503, true), refused(401, true), ok];
    const sender: Sender = async () => answers.shift()!;
    for (const wait of [30, 120]) {
      await tick(sender);
      expect(await row(id)).toMatchObject({ state: "pending", settledAt: null });
      const left = await secondsLeft(id);
      expect(left).toBeGreaterThan(wait / 2);
      expect(left).toBeLessThanOrEqual(wait);
      await makeDue(id);
    }
    await tick(sender);
    expect(await row(id)).toMatchObject({ state: "sent", attempts: 3 });
    expect(events.map((e) => [e.evt, e.code])).toEqual([["email_retry", "http-503"], ["email_retry", "http-401"], ["email_sent", null]]);
  });

  it("gives up at once on a final refusal", async () => {
    const id = await queue();
    await tick(async () => refused(422, false));
    expect(await row(id)).toMatchObject({ state: "failed", failure: "http-422", sealed: null, attempts: 1 });
    expect(events).toMatchObject([{ evt: "email_failed", code: "http-422" }]);
  });

  it("an expired message is failed, logged and counted, and is not sent", async () => {
    const id = await queue();
    await db.update(emailOutbox).set({ expiresAt: dsql`now()` }).where(eq(emailOutbox.id, id));
    const sender = vi.fn<Sender>(async () => ok);
    await tick(sender);
    expect(sender).not.toHaveBeenCalled();
    expect(await row(id)).toMatchObject({ state: "failed", failure: "expired", sealed: null });
    expect(events).toMatchObject([{ evt: "email_failed", id, code: "expired" }]);
    expect(emailStatus()).toMatchObject({ transport: "http", failedLastDay: 1, oldestDueSeconds: null, lastTickAt: new Date(clock).toISOString() });
  });

  it("gives up on a message sealed under another secret, and sends the next one", async () => {
    const [old, fresh] = [await queue("old"), await queue("new")];
    await db.update(emailOutbox).set({ sealed: emailKeys("another-integration-secret").seal(old, { to: "a@example.test", subject: "", text: "", html: "" }) }).where(eq(emailOutbox.id, old));
    await tick(async () => ok);
    expect(await row(old)).toMatchObject({ state: "failed", failure: "unreadable" });
    expect(await row(fresh)).toMatchObject({ state: "sent" });
  });

  it("a sender that never answers holds no transaction and no request, and is cut off", async () => {
    const id = await queue();
    const held = heldSender();
    const running = tick(held.sender);
    await held.arrived;
    const open = await sql`select state from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and xact_start is not null`;
    expect(open).toEqual([]);
    await queue("bea");
    held.answer(ok);
    await running;

    await queue("cleo");
    await tick(() => new Promise(() => {}), { sendTimeoutMs: 20 });
    expect(events.at(-1)).toMatchObject({ evt: "email_retry", code: "timeout" });
    expect(await row(id)).toMatchObject({ state: "sent" });
  });

  it("a sender that throws is tried again, and its words stay out of the log and the row", async () => {
    const id = await queue();
    await tick(async () => {
      throw new Error("canary-provider said canary-ana@example.test");
    });
    expect(await row(id)).toMatchObject({ state: "pending" });
    expect(events).toMatchObject([{ evt: "email_retry", code: "network" }]);
  });

  it("no log line, status or column holds an address, a link or what the provider said", async () => {
    const ids = [await queue("sent"), await queue("failed"), await queue("waiting")];
    const answers: SendResult[] = [
      { ok: true, providerId: "canary-ana@example.test" },
      { ok: false, retry: false, code: "canary said no to canary-ana@example.test" },
      { ok: false, retry: true, code: "Canary body" },
    ];
    await tick(async () => answers.shift()!);
    const stored = await sql<{ all: string }[]>`select row_to_json(o)::text as all from email_outbox o`;
    expect(stored).toHaveLength(ids.length);
    const seen = JSON.stringify([stored, events, emailStatus()]);
    expect(seen).not.toMatch(/canary|example\.test/i);
    expect(events.map((e) => e.code)).toEqual([null, "bad-answer", "bad-answer"]);
  });
});

describe("two workers and a crash", () => {
  it("a crash after sending sends again under the same id, and the late answer changes nothing", async () => {
    const id = await queue();
    const [first, second] = [heldSender(), heldSender()];
    const crashed = tick(first.sender);
    expect(await first.arrived).toBe(id);
    await makeDue(id); // the lease ends
    const retried = tick(second.sender);
    expect(await second.arrived).toBe(id);

    first.answer(refused(422, false));
    await crashed;
    expect(await row(id)).toMatchObject({ state: "pending", attempts: 2 });
    expect(events).toEqual([]);

    second.answer(ok);
    await retried;
    expect(await row(id)).toMatchObject({ state: "sent", attempts: 2 });
  });

  it("20 messages are each sent once", async () => {
    const ids = [];
    for (let i = 0; i < 20; i++) ids.push(await queue(`n${i}`));
    const sent: string[] = [];
    const sender: Sender = async (_e, { id }) => (sent.push(id), ok);
    await Promise.all([tick(sender), tick(sender)]);
    expect(sent.toSorted()).toEqual(ids.toSorted());
  });

  it("a message another worker is claiming holds up no other", async () => {
    const [first, second] = [await queue("first"), await queue("second")];
    await db.update(emailOutbox).set({ nextAttemptAt: dsql`now() - interval '1 minute'` }).where(eq(emailOutbox.id, first));
    await sql.begin(async (other) => {
      await other`select 1 from email_outbox where id = ${first} for update`;
      await tick(async () => ok);
    });
    expect(await row(first)).toMatchObject({ state: "pending", attempts: 0 });
    expect(await row(second)).toMatchObject({ state: "sent" });
  });
});

describe("a message that expires", () => {
  const expire = (id: string) => db.update(emailOutbox).set({ expiresAt: dsql`now()` }).where(eq(emailOutbox.id, id));

  it("while it is being sent is left to the one who sends it", async () => {
    const id = await queue();
    const held = heldSender();
    const sending = tick(held.sender);
    await held.arrived;
    await expire(id);
    await tick(async () => ok);
    expect(await row(id)).toMatchObject({ state: "pending" });

    held.answer(ok);
    await sending;
    expect(await row(id)).toMatchObject({ state: "sent", attempts: 1 });
    expect(events.map((e) => e.evt)).toEqual(["email_sent"]);
  });

  it("is given up once the lease of a crashed attempt ends", async () => {
    const id = await queue();
    const held = heldSender();
    const crashed = tick(held.sender);
    await held.arrived;
    await expire(id);
    await makeDue(id);
    await tick(async () => ok);
    expect(await row(id)).toMatchObject({ state: "failed", failure: "expired" });
    held.answer(ok);
    await crashed;
    expect(events.map((e) => e.evt)).toEqual(["email_failed"]);
  });

  it("before its next try is given up at its date, not at that try", async () => {
    const id = await queue("ana", 10_000);
    await tick(async () => refused(503, true));
    const [left] = await sql<{ same: boolean }[]>`select next_attempt_at = expires_at as same from email_outbox where id = ${id}`;
    expect(left).toEqual({ same: true });
  });
});

describe("the lease", () => {
  it("must outlast a send: a longer limit is refused before anything is claimed", async () => {
    const id = await queue();
    const sender = vi.fn<Sender>(async () => ok);
    await expect(tick(sender, { sendTimeoutMs: 60_000 })).rejects.toThrow("lease");
    expect(() => startEmailWorker(withSender(sender, { sendTimeoutMs: 60_000 }))).toThrow("lease");
    expect(sender).not.toHaveBeenCalled();
    expect(await row(id)).toMatchObject({ attempts: 0 });
  });
});

describe("upkeep", () => {
  it("off: expires and cleans up, and claims nothing", async () => {
    const [waiting, expired, old, recent] = [await queue("a"), await queue("b"), await queue("c"), await queue("d")];
    await db.update(emailOutbox).set({ expiresAt: dsql`now()` }).where(eq(emailOutbox.id, expired));
    for (const [id, days] of [[old, 31], [recent, 29]] as const) {
      await db.update(emailOutbox).set({ state: "sent", sealed: null, settledAt: dsql`now() - ${`${days} days`}::interval` }).where(eq(emailOutbox.id, id));
    }
    await runEmailTick({ ...withSender(async () => ok), via: { transport: "off" } });
    expect(await row(waiting)).toMatchObject({ state: "pending", attempts: 0 });
    expect(await row(expired)).toMatchObject({ state: "failed" });
    expect(await row(old)).toBeUndefined();
    expect(await row(recent)).toBeDefined();
    expect(emailStatus().transport).toBe("off");
  });

  it("starts once, goes on after a tick that failed, and stops", async () => {
    const failures: unknown[] = [];
    let broken = true;
    const flaky = new Proxy(db, { get: (target, key) => { if (broken) throw new Error("the database is away"); return Reflect.get(target, key); } });
    const deps = withSender(async () => ok, { db: flaky, failed: (e) => failures.push(e), intervalMs: 5 });
    const worker = startEmailWorker(deps);
    try {
      expect(startEmailWorker(deps)).toBe(worker);
      await vi.waitFor(() => expect(failures.length).toBeGreaterThan(1));
      const id = await queue();
      broken = false;
      await vi.waitFor(async () => expect(await row(id)).toMatchObject({ state: "sent" }));
    } finally {
      worker.stop();
    }
    const next = startEmailWorker(deps);
    expect(next).not.toBe(worker);
    next.stop();
  });
});
