// CLK-452: queueing a message inside the caller's own transaction. Nothing here sends, so the file can use the shared
// database: every test has its own address and kind.
import { randomUUID } from "node:crypto";
import { eq, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import * as schema from "@/db/schema";
import { dropWaiting, type EmailLimits, emailKeys, type QueueInput, queueEmail } from "@/server/email";
import { untilBlockedBy } from "./helpers/barrier";

const { emailOutbox } = schema;
const sql = postgres(inject("databaseUrl"), { max: 8, onnotice: () => {} });
const db = drizzle(sql, { schema });
afterAll(() => sql.end());

const keys = emailKeys("integration-test-secret-0123456789");
const limits: EmailLimits = { perRecipientHour: 5, perRecipientDay: 10, perKindHour: 200 };
const HOUR = 3_600_000;
const content = { subject: "Canary subject", text: "canary-text https://app.example.com/t/canary-token", html: "<p>canary-html</p>" };
let to = "";
let kind = "";
beforeEach(() => {
  to = `canary-${randomUUID().slice(0, 8)}@example.test`;
  kind = `k-${randomUUID().slice(0, 8)}`;
});
type QueueDb = Parameters<typeof queueEmail>[0];
const queue = (over: Partial<QueueInput> = {}, o: { on?: boolean; limits?: EmailLimits } = {}, tx: QueueDb = db) =>
  queueEmail(tx, { kind, to, content, expiresAt: new Date(Date.now() + HOUR), ...over }, { keys, limits, on: true, ...o });
const rows = () => db.select().from(emailOutbox).where(eq(emailOutbox.kind, kind));
const limited = { ok: false, reason: "limited" };
const age = (by: string) => db.update(emailOutbox).set({ createdAt: dsql`now() - ${by}::interval` }).where(eq(emailOutbox.kind, kind));

describe("queueing", () => {
  it("writes one waiting row that opens to the message", async () => {
    const result = await queue();
    const [row, ...more] = await rows();
    expect(more).toEqual([]);
    expect(result).toEqual({ ok: true, id: row!.id });
    expect(row).toMatchObject({ state: "pending", attempts: 0, settledAt: null, recipientKey: keys.recipientKey(to) });
    expect(keys.open(row!.id, row!.sealed!)).toEqual({ to, ...content });
  });

  it("writes nothing when email is off", async () => {
    expect(await queue({}, { on: false })).toEqual({ ok: false, reason: "off" });
    expect(await rows()).toEqual([]);
  });

  it("a rolled-back change sends nothing", async () => {
    const undo = new Error("the change failed");
    await expect(
      db.transaction(async (tx) => {
        expect(await queue({}, {}, tx)).toMatchObject({ ok: true });
        throw undo;
      }),
    ).rejects.toBe(undo);
    expect(await rows()).toEqual([]);
  });

  it("no column of a waiting row holds the address, the link or the text", async () => {
    await queue();
    const [row] = await sql<{ all: string }[]>`select row_to_json(o)::text as all from email_outbox o where kind = ${kind}`;
    expect(row!.all).toContain(kind);
    expect(row!.all).not.toMatch(/canary|example\.(test|com)/i);
  });

  it.each<[string, () => Partial<QueueInput>]>([
    ["an address without a domain", () => ({ to: "canary" })],
    ["an address with a line break", () => ({ to: "canary@example.test\nBcc: x@example.test" })],
    ["an address that is too long", () => ({ to: `${"c".repeat(250)}@example.test` })],
    ["a subject that is too long", () => ({ content: { ...content, subject: "s".repeat(151) } })],
    ["a text that is too long", () => ({ content: { ...content, text: "s".repeat(20_001) } })],
    ["an HTML part that is too long", () => ({ content: { ...content, html: "s".repeat(50_001) } })],
    ["more than a day of waiting", () => ({ expiresAt: new Date(Date.now() + 25 * HOUR) })],
    ["a message that has expired already", () => ({ expiresAt: new Date(Date.now() - 1) })],
    ["a date that is none", () => ({ expiresAt: new Date(NaN) })],
    ["a kind that is not a name", () => ({ kind: "Canary kind" })],
  ])("refuses %s, and the error shows no content", async (_what, over) => {
    const error = await queue(over()).then(() => null, (e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error!.message).not.toMatch(/canary|example/i);
    expect(await rows()).toEqual([]);
  });

  it("the database refuses a settled row that still has its content, and a waiting one without", async () => {
    await queue();
    const broken = async (set: postgres.PendingQuery<postgres.Row[]>) => expect(set).rejects.toMatchObject({ constraint_name: "email_outbox_settled" });
    await broken(sql`update email_outbox set state = 'sent', settled_at = now() where kind = ${kind}`);
    await broken(sql`update email_outbox set state = 'failed', sealed = null where kind = ${kind}`);
    await broken(sql`update email_outbox set sealed = null where kind = ${kind}`);
  });
});

describe("limits", () => {
  it("refuses the sixth message of an hour to one address, in any case, and no other address", async () => {
    for (let i = 0; i < 5; i++) expect(await queue()).toMatchObject({ ok: true });
    expect(await queue({ to: to.toUpperCase() })).toEqual(limited);
    expect(await queue({ to: `other-${to}` })).toMatchObject({ ok: true });
    await age("61 minutes");
    expect(await queue()).toMatchObject({ ok: true });
  });

  it("refuses the eleventh of a day", async () => {
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 5; j++) expect(await queue()).toMatchObject({ ok: true });
      await age("2 hours");
    }
    expect(await queue()).toEqual(limited);
    await age("25 hours");
    expect(await queue()).toMatchObject({ ok: true });
  });

  it("refuses one when six arrive together", async () => {
    let waiting: Promise<unknown[]> | undefined;
    await db.transaction(async (tx) => {
      expect(await queue({}, {}, tx)).toMatchObject({ ok: true });
      const [me] = await tx.execute<{ pid: number }>(dsql`select pg_backend_pid() as pid`);
      waiting = Promise.all(Array.from({ length: 5 }, () => db.transaction((other) => queue({}, {}, other))));
      await untilBlockedBy(sql, me!.pid, 5);
    });
    const results = await waiting!;
    expect(results.filter((r) => (r as { ok: boolean }).ok)).toHaveLength(4);
    expect(await rows()).toHaveLength(5);
  });

  it("caps one kind and leaves room for another", async () => {
    const three = { ...limits, perKindHour: 3 };
    for (let i = 0; i < 3; i++) expect(await queue({ to: `${i}-${to}` }, { limits: three })).toMatchObject({ ok: true });
    expect(await queue({ to: `4-${to}` }, { limits: three })).toEqual(limited);
    expect(await queue({ to: `4-${to}`, kind: `${kind}-b` }, { limits: three })).toMatchObject({ ok: true });
  });

  it("counts a kind that is counted alone by itself, and leaves it out of the others' count", async () => {
    const alone = { ...limits, countedAlone: [`${kind}-own`] };
    const fill = async (k: string) => {
      for (let i = 0; i < 5; i++) expect(await queue({ kind: k }, { limits: alone })).toMatchObject({ ok: true });
      expect(await queue({ kind: k }, { limits: alone })).toEqual(limited);
    };
    await fill(kind);
    expect(await queue({ kind: `${kind}-b` }, { limits: alone })).toEqual(limited);
    await fill(`${kind}-own`);
    await age("2 hours");
    expect(await queue({}, { limits: alone })).toMatchObject({ ok: true });
  });
});

describe("dropWaiting", () => {
  it("deletes what waits for an address, in any case, and no settled message or other address", async () => {
    await queue();
    await sql`update email_outbox set state = 'sent', sealed = null, settled_at = now() where kind = ${kind}`;
    await queue();
    await queue({ to: `other-${to}` });
    await dropWaiting(db, to.toUpperCase(), keys);
    const left = await rows();
    expect(left.map((r) => [r.state, r.recipientKey === keys.recipientKey(to)]).sort()).toEqual([["pending", false], ["sent", true]]);
  });
});
