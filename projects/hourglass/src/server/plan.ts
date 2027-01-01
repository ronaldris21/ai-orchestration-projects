import "server-only";
// This product's side of billing: the only file that reads the billing settings, and the one that knows what a
// workspace is. The module itself is src/server/billing/.
import { eq } from "drizzle-orm";
import { CATALOG, type Gives } from "@/config/billing";
import { workspaces } from "@/db/schema";
import { getDb } from "@/db/client";
import { planState, type PlanState } from "@/lib/billing/plan";
import type { Catalog } from "@/lib/billing/types";
import { billingLine } from "@/lib/error-log";
import {
  type BillingDeps,
  type BillingSettings,
  checkInbox,
  failureCode,
  handleDue,
  inboxNumbers,
  readBillingSettings,
  startBillingWorker,
  stripeProvider,
  subscriptionsOf,
  watchBilling,
} from "@/server/billing";
import type { Tx } from "./entry-refs";
import type { Db } from "./workspaces";

export type { Gives } from "@/config/billing";

/** A database or the caller's transaction. */
export type PlanExecutor = Db | Tx;

/** Where the test provider may run. Anywhere else, an unknown environment included, it would give plans away. */
const FAKE_ENVS = ["development", "testing", "e2e", "preview"];
/** With the test provider nobody has to choose a plan either, unless a test moves the date. */
const FAKE_STARTS_AT = "2100-01-01T00:00:00Z";

/** Throws an error that names the wrong setting, never its value. `src/instrumentation.ts` stops the boot on it. */
export function billingSettings(): BillingSettings {
  return readBillingSettings(process.env, {
    fakeAllowed: FAKE_ENVS.includes(process.env.APP_ENV ?? ""),
    live: process.env.APP_ENV === "production",
    priceKeys: CATALOG.plans.flatMap((p) => p.prices.map((price) => price.key)),
  });
}

const toStderr = (line: string) => void process.stderr.write(`${line}\n`);
const logTo = (write: (line: string) => void): BillingDeps["log"] => (event) =>
  write(billingLine({ event, now: new Date(), app: { version: process.env.APP_VERSION ?? "unknown", env: process.env.APP_ENV ?? "unknown" } }));

/**
 * What the billing module works with, for the configured provider. null: billing is off, or on the test provider, which
 * only moves the date from which a plan is needed until CLK-458 builds it. Nobody can pay then, so nothing is received,
 * asked or counted, and the webhook address answers 404.
 */
export function billing(write: (line: string) => void = toStderr): BillingDeps | null {
  const settings = billingSettings();
  if (settings.provider !== "stripe") return null;
  return { db: getDb(), provider: stripeProvider(settings), now: () => new Date(), log: logTo(write) };
}

/** Starts the jobs of this process, if there is a provider. Never throws: a fault in billing may not stop the app. */
export function startBilling(write: (line: string) => void): void {
  try {
    const d = billing(write);
    if (!d) return;
    watchBilling(true);
    const inbox = async () => void (await handleDue(d, { max: 20 }));
    const numbers = () => checkInbox(() => inboxNumbers(d), d.log);
    startBillingWorker(
      [
        { name: "inbox", everyMs: 30_000, firstAfterMs: 5_000, run: inbox },
        // After the inbox's first turn: what came due while the app was down is no reason for an alert.
        { name: "numbers", everyMs: 60_000, firstAfterMs: 60_000, run: numbers },
      ],
      d.log,
    );
  } catch (err) {
    watchBilling(false);
    logTo(write)({ evt: "billing_failed", step: "start", code: failureCode(err) });
  }
}

/** The catalog with the date that counts for this provider. */
const catalogFor = (settings: BillingSettings): Catalog<Gives> =>
  settings.provider === "fake" ? { ...CATALOG, legacyBefore: settings.startsAt ?? FAKE_STARTS_AT } : CATALOG;

async function createdAtOf(db: PlanExecutor, workspaceId: string): Promise<Date> {
  const [row] = await db.select({ createdAt: workspaces.createdAt }).from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!row) throw new Error("This workspace no longer exists.");
  return row.createdAt;
}

/**
 * Which plan a workspace is on. Without a provider nobody can pay, so everybody keeps everything, without a query.
 * With one the subscriptions are always read, so that a workspace that keeps everything still sees what it is charged for.
 */
export async function workspacePlan(db: PlanExecutor, workspace: { id: string }): Promise<PlanState<Gives>> {
  const settings = billingSettings();
  const now = new Date();
  if (settings.provider === "off") return planState({ ...CATALOG, legacyBefore: null }, { createdAt: now, subscriptions: [] }, now);
  const createdAt = await createdAtOf(db, workspace.id);
  return planState(catalogFor(settings), { createdAt, subscriptions: await subscriptionsOf(db, workspace.id) }, now);
}

/**
 * How many people a workspace may have. null: no limit. The subscriptions are read only when one could raise the limit,
 * so a failing billing query never keeps anybody out of a workspace that has none.
 */
export async function memberLimit(db: PlanExecutor, workspaceId: string): Promise<number | null> {
  const settings = billingSettings();
  if (settings.provider === "off") return null;
  const catalog = catalogFor(settings);
  const now = new Date();
  const createdAt = await createdAtOf(db, workspaceId);
  const unpaid = planState(catalog, { createdAt, subscriptions: [] }, now).plan.gives.maxMembers;
  if (unpaid === null) return null;
  return planState(catalog, { createdAt, subscriptions: await subscriptionsOf(db, workspaceId) }, now).plan.gives.maxMembers;
}
