import "server-only";
import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { billingEvents } from "@/db/schema/billing";
import { type BillingDeps, failureCode, type SyncResult, syncSubscription } from "./sync";

// What the provider tells us, stored once and handled later. An event says only which subscription to ask about.
// A claim commits at once and leases the event for longer than a question may take, so no transaction is open while the
// provider is asked. Every date in the table is the database's own clock.

const t = billingEvents;
const LEASE = "2 minutes";
const WAITS = ["1 minute", "5 minutes", "15 minutes", "1 hour"];
const LAST_WAIT = "3 hours";
const MAX_TRIES = 10;
const MAX_TYPE = 100;
const QUIET_MS = 60_000;

const ahead = (span: string) => sql`now() + ${span}::interval`;

export type Received = "stored" | "repeat" | "unsigned";

/** Anybody can send an unsigned one, so a flood writes one line a minute, with the number since the line before. */
const unsigned = { count: 0, loggedAt: -Infinity };
function logUnsigned(d: BillingDeps) {
  const at = d.now().getTime();
  unsigned.count += 1;
  if (Math.abs(at - unsigned.loggedAt) < QUIET_MS) return;
  d.log({ evt: "billing_unsigned", provider: d.provider.id, count: unsigned.count });
  Object.assign(unsigned, { count: 0, loggedAt: at });
}

/**
 * Stores a signed event and asks nothing yet. One that came to nothing is opened again when the provider repeats it:
 * that is how somebody resends it from the provider's dashboard. Throws for a signed one that we can't read, and when
 * the database fails: the provider then sends it again.
 */
export async function receiveWebhook(d: BillingDeps, body: Uint8Array, headers: Headers): Promise<Received> {
  const event = d.provider.readWebhook(body, headers, d.now());
  if (!event) {
    logUnsigned(d);
    return "unsigned";
  }
  const now = sql`now()`;
  const done = event.subscriptionId === null ? ({ finishedAt: now, outcome: "ignored" } as const) : {};
  const stored = await d.db
    .insert(t)
    .values({ ...event, type: event.type.slice(0, MAX_TYPE), provider: d.provider.id, receivedAt: now, dueAt: now, ...done })
    .onConflictDoUpdate({
      target: [t.provider, t.eventId],
      set: { attempts: 0, dueAt: now, finishedAt: null, outcome: null },
      setWhere: inArray(t.outcome, ["gave_up", "unknown_subscription"]),
    })
    .returning({ eventId: t.eventId });
  return stored.length > 0 ? "stored" : "repeat";
}

/** `lease` is text, because a Date drops the microseconds. */
type Claimed = { eventId: string; subscriptionId: string; attempts: number; lease: string };

/** Takes the event that is due longest, in one statement. Until the lease ends nobody else takes it. */
async function claimNext(d: BillingDeps): Promise<Claimed | undefined> {
  const mine = and(eq(t.provider, d.provider.id), isNull(t.finishedAt));
  const due = d.db
    .select({ eventId: t.eventId })
    .from(t)
    .where(and(mine, lte(t.dueAt, sql`now()`)))
    .orderBy(t.dueAt)
    .limit(1)
    .for("update", { skipLocked: true });
  const [claimed] = await d.db
    .update(t)
    .set({ attempts: sql`${t.attempts} + 1`, dueAt: ahead(LEASE) })
    .where(and(mine, eq(t.eventId, due)))
    // An event without a subscription is stored finished.
    .returning({ eventId: t.eventId, subscriptionId: sql<string>`${t.subscriptionId}`, attempts: t.attempts, lease: sql<string>`${t.dueAt}::text` });
  return claimed;
}

/**
 * False when somebody else took the event after this claim: then it changes nothing. The lease alone says so: an event is
 * claimed only once its date has passed, and then gets one 2 minutes ahead, so every later claim has a later lease.
 * `attempts` can't say it, because an event that is sent again starts at 0.
 */
async function settle(d: BillingDeps, e: Claimed, set: PgUpdateSetSource<typeof t>): Promise<boolean> {
  const rows = await d.db
    .update(t)
    .set(set)
    .where(and(eq(t.provider, d.provider.id), eq(t.eventId, e.eventId), isNull(t.finishedAt), eq(t.dueAt, sql`${e.lease}::timestamptz`)))
    .returning({ eventId: t.eventId });
  return rows.length > 0;
}

const OUTCOME = { applied: "applied", stale: "applied", not_found: "unknown_subscription", unknown_subscription: "unknown_subscription" } as const satisfies Record<SyncResult, string>;
const finished = (outcome: "applied" | "unknown_subscription" | "gave_up") => ({ finishedAt: sql`now()`, outcome });

async function handle(d: BillingDeps, e: Claimed): Promise<void> {
  const started = performance.now();
  const { eventId, attempts, subscriptionId } = e;
  const on: BillingDeps = { ...d, log: (line) => d.log({ ...line, eventId, attempts }) };
  let result: SyncResult;
  try {
    result = await syncSubscription(on, subscriptionId);
  } catch (err) {
    const last = attempts >= MAX_TRIES;
    const mine = await settle(d, e, last ? finished("gave_up") : { dueAt: ahead(WAITS[attempts - 1] ?? LAST_WAIT) });
    if (mine) on.log({ evt: last ? "billing_gave_up" : "billing_retry", provider: d.provider.id, subscriptionId, code: failureCode(err), ms: Math.round(performance.now() - started) });
    return;
  }
  await settle(d, e, finished(OUTCOME[result]));
}

/** Handles at most `max` due events, one after another. Returns how many it took. Throws when the database fails. */
export async function handleDue(d: BillingDeps, { max }: { max: number }): Promise<number> {
  for (let taken = 0; taken < max; taken++) {
    const claimed = await claimNext(d);
    if (!claimed) return taken;
    await handle(d, claimed);
  }
  return max;
}

export type InboxNumbers = { oldestDueSeconds: number | null; gaveUpLastDay: number; unassignedLastDay: number };

/** One query: how late the oldest waiting event is, and what came to nothing since yesterday. */
export async function inboxNumbers(d: BillingDeps): Promise<InboxNumbers> {
  const lately = (outcome: "gave_up" | "unknown_subscription") => sql<number>`(count(*) filter (where ${t.outcome} = ${outcome} and ${t.finishedAt} > now() - interval '1 day'))::int`;
  const [row] = await d.db
    .select({
      oldestDueSeconds: sql<number | null>`floor(extract(epoch from now() - min(${t.dueAt}) filter (where ${t.finishedAt} is null and ${t.dueAt} <= now())))::int`,
      gaveUpLastDay: lately("gave_up"),
      unassignedLastDay: lately("unknown_subscription"),
    })
    .from(t)
    .where(eq(t.provider, d.provider.id));
  return row ?? { oldestDueSeconds: null, gaveUpLastDay: 0, unassignedLastDay: 0 };
}
