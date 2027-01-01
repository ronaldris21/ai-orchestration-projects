import "server-only";
// This product's side of billing: the only file that reads the billing settings, and the one that knows what a
// workspace is. The module itself is src/server/billing/.
import { eq } from "drizzle-orm";
import { CATALOG, type Gives } from "@/config/billing";
import { workspaces } from "@/db/schema";
import { planState, type PlanState } from "@/lib/billing/plan";
import type { Catalog } from "@/lib/billing/types";
import { readBillingSettings, subscriptionsOf, type BillingSettings } from "@/server/billing";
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
  const settings = readBillingSettings(process.env, {
    fakeAllowed: FAKE_ENVS.includes(process.env.APP_ENV ?? ""),
    live: process.env.APP_ENV === "production",
    priceKeys: CATALOG.plans.flatMap((p) => p.prices.map((price) => price.key)),
  });
  if (settings.provider === "stripe") throw new Error("BILLING_PROVIDER=stripe is not built yet (CLK-462).");
  return settings;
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
