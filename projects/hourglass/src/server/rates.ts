import "server-only";
// Hourly rates and the workspace currency, for owners and admins only. Rules: docs/schema-contract.md, "Money".
import { and, desc, eq, isNull, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { billableRates, workspaces } from "@/db/schema";
import { line } from "@/lib/input";
import { currencyCodes, parseMoney } from "@/lib/money";
import { addDays, localDate, startOfLocalDay } from "@/lib/time";
import type { Context } from "./context";
import type { Tx } from "./entry-refs";
import { canManageTeam } from "./roles";
import { EARLIEST_ENTRY_TIME } from "./time-entry-input";

/** Applies until the next one's `from`. `minor` is null for "no rate". */
export type Rate = { id: number; minor: number | null; from: Date };
/** `rates`: the workspace's own, in force, in its current currency, latest start first. `hasRates`: any scope has one. */
export type Billing = { currency: string; rates: Rate[]; hasRates: boolean };
/** The workspace. CLK-291 adds a project and a person. */
export type RateScope = null;
/** A civil date in the caller's time zone, or the start of all time tracking. */
export type RateStart = "beginning" | string;
export type RateField = "rate" | "from";
export type RateResult = { ok: true } | { ok: false; code: "forbidden" | "invalid" | "conflict" | "confirm"; error: string; field?: RateField };

type Refusal = Extract<RateResult, { ok: false }>;
const refuse = (code: Refusal["code"], error: string, field?: RateField): Refusal => ({ ok: false, code, error, field });
const RATE_CHANGED = "This rate was changed. Reload.";

export const rateIdInput = z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const civilDate = z.iso
  .date()
  .refine((d) => addDays(d, 0) === d)
  .refine((d) => d >= "2000-01-01" && d <= "2100-12-31");
export const rateInput = z.object({
  rateId: rateIdInput.optional(),
  rate: line(64),
  currency: line(3),
  from: z.union([z.literal("beginning"), civilDate]),
});
const currencyInput = z
  .string()
  .max(3)
  .refine((code) => currencyCodes().includes(code));

const inForce = (ctx: Context, currency: string): SQL | undefined =>
  and(eq(billableRates.workspaceId, ctx.workspace.id), eq(billableRates.currency, currency), isNull(billableRates.replacedAt));
const workspaceScope = and(isNull(billableRates.projectId), isNull(billableRates.userId));

/** Null for a member, who never learns a rate or the currency. */
export async function getBilling(ctx: Context): Promise<Billing | null> {
  if (!canManageTeam(ctx.role)) return null;
  const db = getDb();
  const [workspace] = await db.select({ currency: workspaces.currency }).from(workspaces).where(eq(workspaces.id, ctx.workspace.id));
  if (!workspace) return null;
  const rates = await db
    .select({ id: billableRates.id, minor: billableRates.rateMinor, from: billableRates.effectiveFrom })
    .from(billableRates)
    .where(and(inForce(ctx, workspace.currency), workspaceScope))
    .orderBy(desc(billableRates.effectiveFrom));
  return { currency: workspace.currency, rates, hasRates: rates.length > 0 || (await anyRate(db, ctx, workspace.currency)) };
}

async function anyRate(db: Pick<Tx, "select">, ctx: Context, currency: string): Promise<boolean> {
  const rows = await db.select({ id: billableRates.id }).from(billableRates).where(inForce(ctx, currency)).limit(1);
  return rows.length > 0;
}

/**
 * Runs a manager's change with the workspace row locked, so changes to its rates and currency run one at a time.
 * NO KEY UPDATE lets the foreign-key checks of timers starting at the same moment through.
 */
async function change(ctx: Context, run: (tx: Tx, currency: string) => Promise<RateResult>): Promise<RateResult> {
  const forbidden = refuse("forbidden", "Only owners and admins can change workspace settings.");
  if (!canManageTeam(ctx.role)) return forbidden;
  return getDb().transaction(async (tx) => {
    const [workspace] = await tx.select({ currency: workspaces.currency }).from(workspaces).where(eq(workspaces.id, ctx.workspace.id)).for("no key update");
    return workspace ? run(tx, workspace.currency) : forbidden;
  });
}

/** Changes the currency without converting anything. Rates belong to the currency they were typed in, so it asks first when some stop applying. */
export async function setCurrency(ctx: Context, input: { currency: unknown; confirmed: boolean }): Promise<RateResult> {
  return change(ctx, async (tx, current) => {
    const parsed = currencyInput.safeParse(input.currency);
    if (!parsed.success) return refuse("invalid", "Pick a currency from the list.");
    const next = parsed.data;
    if (next === current) return { ok: true };
    if (!input.confirmed && (await anyRate(tx, ctx, current))) {
      return refuse(
        "confirm",
        `Rates set in ${current} stop applying, so set your workspace, project and member rates again in ${next}. Until then, time can show no amount, or use a more general ${next} rate. Nothing is converted. Changing back to ${current} restores them.`,
      );
    }
    await tx.update(workspaces).set({ currency: next }).where(eq(workspaces.id, ctx.workspace.id));
    return { ok: true };
  });
}

/** The instant a rate starts. A correction that keeps the date keeps the stored instant, whatever zone it was set in. */
function startOf(ctx: Context, from: RateStart, corrected: Rate | undefined): Date | Refusal {
  if (from === "beginning") return EARLIEST_ENTRY_TIME;
  const zone = ctx.user.timezone;
  if (corrected && from === localDate(corrected.from, zone)) return corrected.from;
  if (from > localDate(new Date(), zone)) return refuse("invalid", "A rate can't start in the future.", "from");
  const start = startOfLocalDay(from, zone);
  if (start < EARLIEST_ENTRY_TIME) return refuse("invalid", "That date is too early. Choose “From the beginning” instead.", "from");
  return start;
}

async function findRate(tx: Tx, ctx: Context, currency: string, match: SQL): Promise<Rate | undefined> {
  const [rate] = await tx
    .select({ id: billableRates.id, minor: billableRates.rateMinor, from: billableRates.effectiveFrom })
    .from(billableRates)
    .where(and(inForce(ctx, currency), workspaceScope, match));
  return rate;
}

/** `now()` is the transaction's time, which a successor's `created_at` shares: that tells a move from a removal. */
const markReplaced = (tx: Tx, ctx: Context, id: number) =>
  tx
    .update(billableRates)
    .set({ replacedAt: sql`now()`, replacedBy: ctx.user.id })
    .where(and(eq(billableRates.id, id), eq(billableRates.workspaceId, ctx.workspace.id)));

type Placed = { start: Date; replaces: Rate | undefined };

/** The start a rate gets and the row it replaces: the one being corrected or moved, else the one with the same start. */
async function place(tx: Tx, ctx: Context, currency: string, { rateId, from }: z.infer<typeof rateInput>): Promise<Placed | Refusal> {
  const corrected = rateId ? await findRate(tx, ctx, currency, eq(billableRates.id, rateId)) : undefined;
  if (rateId && !corrected) return refuse("conflict", RATE_CHANGED);
  const start = startOf(ctx, from, corrected);
  if (!(start instanceof Date)) return start;
  const sameStart = await findRate(tx, ctx, currency, eq(billableRates.effectiveFrom, start));
  if (corrected && sameStart && sameStart.id !== corrected.id) return refuse("invalid", "Another rate already starts then. Change that one instead.", "from");
  return { start, replaces: corrected ?? sameStart };
}

/** Without `rateId`: adds a rate, or corrects the one with the same start. With it: corrects or moves that rate. */
export async function setRate(ctx: Context, _scope: RateScope, input: z.infer<typeof rateInput>): Promise<RateResult> {
  return change(ctx, async (tx, currency) => {
    if (input.currency !== currency) return refuse("conflict", "The currency changed. Reload and check the rate.");
    const rate = parseMoney(input.rate, currency);
    if (!rate.ok) return refuse("invalid", rate.error, "rate");
    const placed = await place(tx, ctx, currency, input);
    if ("ok" in placed) return placed;
    if (placed.replaces) await markReplaced(tx, ctx, placed.replaces.id);
    await tx.insert(billableRates).values({ workspaceId: ctx.workspace.id, currency, rateMinor: rate.minor, effectiveFrom: placed.start, createdBy: ctx.user.id });
    return { ok: true };
  });
}

/** The rate before it then applies until the next one starts. */
export async function removeRate(ctx: Context, _scope: RateScope, rateId: number): Promise<RateResult> {
  return change(ctx, async (tx, currency) => {
    const rate = await findRate(tx, ctx, currency, eq(billableRates.id, rateId));
    if (!rate) return refuse("conflict", RATE_CHANGED);
    await markReplaced(tx, ctx, rate.id);
    return { ok: true };
  });
}
