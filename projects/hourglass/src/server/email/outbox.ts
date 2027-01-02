import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, lt, lte, notInArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { emailOutbox } from "@/db/schema/email-outbox";
import type { Email } from "./message";
import type { EmailKeys } from "./seal";

// The only file that touches the table. Every time in it is the database's own clock.

/** A database or a transaction, whatever its schema. */
export type EmailDb = Pick<PgDatabase<PgQueryResultHKT>, "select" | "insert" | "update" | "delete" | "execute">;

export type QueueInput = { kind: string; to: string; content: Omit<Email, "to">; expiresAt: Date };
export type QueueResult = { ok: true; id: string } | { ok: false; reason: "off" | "limited" };
export type EmailLimits = {
  perRecipientHour: number;
  perRecipientDay: number;
  perKindHour: number;
  /** Each of these kinds has the two counts per recipient to itself, so that no other message can use them up. */
  countedAlone?: readonly string[];
};

/** A provider remembers an idempotency key for 24 hours, so within that a retry can't send twice. */
const MAX_LIFE_MS = 24 * 60 * 60 * 1000;
const RETENTION = "30 days";
const PURGE_BATCH = 500;
/** How long a claim keeps a message from everybody else. A send must end well before (worker.ts). */
export const LEASE_MS = 60_000;
const WAITS = ["30 seconds", "2 minutes", "10 minutes", "30 minutes"];
const LAST_WAIT = "1 hour";

const ago = (span: string) => sql`now() - ${span}::interval`;
const ahead = (span: string) => sql`now() + ${span}::interval`;
const due = sql`${emailOutbox.nextAttemptAt} <= now()`;

/** What the caller got wrong, if anything. A mistake here is a bug of ours, and its error shows no content. */
function mistake({ kind, to, content, expiresAt }: QueueInput): string | null {
  const life = expiresAt.getTime() - Date.now();
  const checks: [boolean, string][] = [
    [/^[a-z][a-z0-9-]{0,39}$/.test(kind), "kind"],
    [to.length <= 254 && /^[^\s\p{Cc}@]+@[^\s\p{Cc}@]+$/u.test(to), "address"],
    [content.subject.length <= 150, "subject"],
    [content.text.length <= 20_000, "text"],
    [content.html.length <= 50_000, "HTML part"],
    [life > 0 && life <= MAX_LIFE_MS, "expiry date"],
  ];
  return checks.find(([right]) => !right)?.[1] ?? null;
}

async function overLimit(tx: EmailDb, recipientKey: string, kind: string, limits: EmailLimits): Promise<boolean> {
  const alone = limits.countedAlone ?? [];
  const together = alone.includes(kind) ? eq(emailOutbox.kind, kind) : notInArray(emailOutbox.kind, [...alone]);
  const [recipient] = await tx
    .select({ hour: sql<number>`count(*) filter (where ${emailOutbox.createdAt} > ${ago("1 hour")})::int`, day: sql<number>`count(*)::int` })
    .from(emailOutbox)
    .where(and(eq(emailOutbox.recipientKey, recipientKey), gt(emailOutbox.createdAt, ago("1 day")), together));
  if (!recipient || recipient.hour >= limits.perRecipientHour || recipient.day >= limits.perRecipientDay) return true;
  // Not locked: requests in flight can pass this one by a few.
  const [sameKind] = await tx
    .select({ hour: sql<number>`count(*)::int` })
    .from(emailOutbox)
    .where(and(eq(emailOutbox.kind, kind), gt(emailOutbox.createdAt, ago("1 hour"))));
  return !sameKind || sameKind.hour >= limits.perKindHour;
}

/**
 * Writes a message into the caller's transaction, as its last step: it is sent only if the transaction commits. The
 * lock on the address is held until then, so that messages to one address are counted one after another. That needs READ
 * COMMITTED, the default: under REPEATABLE READ the count misses what committed while it waited. A transaction that
 * queues to two addresses must always take them in the same order, or two of them deadlock.
 */
export async function queueEmail(tx: EmailDb, m: QueueInput, o: { keys: EmailKeys; limits: EmailLimits; on: boolean }): Promise<QueueResult> {
  if (!o.on) return { ok: false, reason: "off" };
  const wrong = mistake(m);
  if (wrong) throw new Error(`This email can't be queued: its ${wrong} is not valid.`);
  const recipientKey = o.keys.recipientKey(m.to);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${recipientKey}, 0))`);
  if (await overLimit(tx, recipientKey, m.kind, o.limits)) return { ok: false, reason: "limited" };
  const id = randomUUID();
  const { subject, text, html } = m.content;
  const sealed = o.keys.seal(id, { to: m.to, subject, text, html });
  await tx.insert(emailOutbox).values({ id, kind: m.kind, recipientKey, sealed, expiresAt: m.expiresAt });
  return { ok: true, id };
}

export type Attempt = { id: string; kind: string; attempts: number };
const ATTEMPT = { id: emailOutbox.id, kind: emailOutbox.kind, attempts: emailOutbox.attempts };
const waiting = eq(emailOutbox.state, "pending");
const settled = (state: "sent" | "failed") => ({ state, sealed: null, settledAt: sql`now()` });

/** Deletes what still waits for an address, in the caller's transaction. A message that is being sent right now can still arrive. */
export async function dropWaiting(tx: EmailDb, to: string, keys: EmailKeys): Promise<void> {
  await tx.delete(emailOutbox).where(and(eq(emailOutbox.recipientKey, keys.recipientKey(to)), waiting));
}

/**
 * Gives up on every waiting message that is past its date. One that is being sent is left to the process that sends it,
 * until its lease ends: it may be delivered at this moment.
 */
export function failExpired(db: EmailDb): Promise<Attempt[]> {
  return db
    .update(emailOutbox)
    .set({ ...settled("failed"), failure: "expired" })
    .where(and(waiting, due, lte(emailOutbox.expiresAt, sql`now()`)))
    .returning(ATTEMPT);
}

/** Takes the message that is due longest, in one statement that commits at once. Until the lease ends nobody else takes it. */
export async function claimNext(db: EmailDb): Promise<(Attempt & { sealed: string }) | null> {
  const next = db
    .select({ id: emailOutbox.id })
    .from(emailOutbox)
    .where(and(waiting, due, gt(emailOutbox.expiresAt, sql`now()`)))
    .orderBy(emailOutbox.nextAttemptAt)
    .limit(1)
    .for("update", { skipLocked: true });
  const [claimed] = await db
    .update(emailOutbox)
    .set({ attempts: sql`${emailOutbox.attempts} + 1`, nextAttemptAt: ahead(`${LEASE_MS} milliseconds`) })
    .where(eq(emailOutbox.id, next))
    .returning({ ...ATTEMPT, sealed: emailOutbox.sealed });
  return claimed ? { ...claimed, sealed: claimed.sealed ?? "" } : null;
}

/** False when a newer attempt has the message, or it is settled: then this one changes nothing. */
async function finish(db: EmailDb, a: Attempt, set: object): Promise<boolean> {
  const done = await db
    .update(emailOutbox)
    .set(set)
    .where(and(eq(emailOutbox.id, a.id), waiting, eq(emailOutbox.attempts, a.attempts)))
    .returning({ id: emailOutbox.id });
  return done.length > 0;
}
export const markSent = (db: EmailDb, a: Attempt, providerId: string | null) => finish(db, a, { ...settled("sent"), providerId });
export const markFailed = (db: EmailDb, a: Attempt, failure: string) => finish(db, a, { ...settled("failed"), failure });
/** Never later than the expiry date, so that the message is given up on time. */
export const retryLater = (db: EmailDb, a: Attempt) =>
  finish(db, a, { nextAttemptAt: sql`least(${ahead(WAITS[a.attempts - 1] ?? LAST_WAIT)}, ${emailOutbox.expiresAt})` });

/** Deletes settled rows after 30 days, one batch per call. */
export async function purgeSettled(db: EmailDb): Promise<void> {
  const old = db.select({ id: emailOutbox.id }).from(emailOutbox).where(lt(emailOutbox.settledAt, ago(RETENTION))).limit(PURGE_BATCH);
  await db.delete(emailOutbox).where(inArray(emailOutbox.id, old));
}

/** `oldestDueSeconds`: how long the message due longest has waited past its time; null when none is due. */
export async function outboxNumbers(db: EmailDb): Promise<{ oldestDueSeconds: number | null; failedLastDay: number }> {
  const [row] = await db
    .select({
      oldestDueSeconds: sql<number | null>`floor(extract(epoch from now() - min(${emailOutbox.nextAttemptAt}) filter (where ${waiting} and ${due})))::int`,
      failedLastDay: sql<number>`(count(*) filter (where ${emailOutbox.state} = 'failed' and ${emailOutbox.settledAt} > ${ago("1 day")}))::int`,
    })
    .from(emailOutbox);
  return row ?? { oldestDueSeconds: null, failedLastDay: 0 };
}
