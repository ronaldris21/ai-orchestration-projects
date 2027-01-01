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

/**
 * Which plan a workspace is on. Without a provider nobody can pay, so everybody keeps everything, without a query.
 * With one the subscriptions are always read, so that a workspace that keeps everything still sees what it is charged for.
 */
export async function workspacePlan(db: Db | Tx, workspace: { id: string }): Promise<PlanState<Gives>> {
  const settings = billingSettings();
  const now = new Date();
  if (settings.provider === "off") return planState({ ...CATALOG, legacyBefore: null }, { createdAt: now, subscriptions: [] }, now);
  const catalog = catalogFor(settings);
  const [row] = await db.select({ createdAt: workspaces.createdAt }).from(workspaces).where(eq(workspaces.id, workspace.id));
  if (!row) throw new Error("This workspace no longer exists.");
  return planState(catalog, { createdAt: row.createdAt, subscriptions: await subscriptionsOf(db, workspace.id) }, now);
}
