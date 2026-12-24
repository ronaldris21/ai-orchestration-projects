import "server-only";
// Hourly rates, for owners and admins only. Rules: docs/schema-contract.md, "Money".
import { and, desc, eq, isNull, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { billableRates, workspaces } from "@/db/schema";
import { line } from "@/lib/input";
import { parseMoney } from "@/lib/money";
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
export type RateResult = { ok: true } | { ok: false; code: "forbidden" | "invalid" | "conflict"; error: string; field?: "rate" | "from" };

type Refusal = Extract<RateResult, { ok: false }>;
const refuse = (code: Refusal["code"], error: string, field?: Refusal["field"]): Refusal => ({ ok: false, code, error, field });
const RATE_CHANGED = "This rate was changed. Reload.";

export const rateIdInput = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const civilDate = z.iso
  .date()
  .refine((d) => addDays(d, 0) === d && d >= "2000-01-01" && d <= "2100-12-31");
/** `from`: a civil date in the caller's time zone, or the start of all time tracking. */
export const rateInput = z.object({
  rateId: z.coerce.number().pipe(rateIdInput).optional(),
  rate: line(64),
  currency: line(3),
  from: z.union([z.literal("beginning"), civilDate]),
});
type RateInput = z.infer<typeof rateInput>;

const inForce = (ctx: Context, currency: string): SQL | undefined =>
  and(eq(billableRates.workspaceId, ctx.workspace.id), eq(billableRates.currency, currency), isNull(billableRates.replacedAt));
const workspaceScope = and(isNull(billableRates.projectId), isNull(billableRates.userId));
const RATE = { id: billableRates.id, minor: billableRates.rateMinor, from: billableRates.effectiveFrom };

/** Null for a member, who never learns a rate or the currency. */
export async function getBilling(ctx: Context): Promise<Billing | null> {
  if (!canManageTeam(ctx.role)) return null;
  const db = getDb();
  const [workspace] = await db.select({ currency: workspaces.currency }).from(workspaces).where(eq(workspaces.id, ctx.workspace.id));
  if (!workspace) return null;
  const current = inForce(ctx, workspace.currency);
  const rates = await db.select(RATE).from(billableRates).where(and(current, workspaceScope)).orderBy(desc(billableRates.effectiveFrom));
  const anyRate = await db.select({ id: billableRates.id }).from(billableRates).where(current).limit(1);
  return { currency: workspace.currency, rates, hasRates: anyRate.length > 0 };
}

/** Runs a manager's change with the workspace row locked, so changes to its rates run one at a time. NO KEY UPDATE doesn't block starting a timer. */
async function change(ctx: Context, run: (tx: Tx, currency: string) => Promise<RateResult>): Promise<RateResult> {
  const forbidden = refuse("forbidden", "Only owners and admins can change workspace settings.");
  if (!canManageTeam(ctx.role)) return forbidden;
  return getDb().transaction(async (tx) => {
    const [workspace] = await tx.select({ currency: workspaces.currency }).from(workspaces).where(eq(workspaces.id, ctx.workspace.id)).for("no key update");
    return workspace ? run(tx, workspace.currency) : forbidden;
  });
}

/** The instant a rate starts. A correction that keeps the date keeps the stored instant, whatever zone it was set in. */
function startOf(ctx: Context, from: RateInput["from"], corrected: Rate | undefined): Date | Refusal {
  if (from === "beginning") return EARLIEST_ENTRY_TIME;
  const zone = ctx.user.timezone;
  if (corrected && from === localDate(corrected.from, zone)) return corrected.from;
  if (from > localDate(new Date(), zone)) return refuse("invalid", "A rate can't start in the future.", "from");
  const start = startOfLocalDay(from, zone);
  if (start < EARLIEST_ENTRY_TIME) return refuse("invalid", "That date is too early. Choose “From the beginning” instead.", "from");
  return start;
}

async function findRate(tx: Tx, ctx: Context, currency: string, match: SQL): Promise<Rate | undefined> {
  const [rate] = await tx.select(RATE).from(billableRates).where(and(inForce(ctx, currency), workspaceScope, match));
  return rate;
}

/** `now()` is the transaction's time, which a successor's `created_at` shares: that tells a move from a removal. */
const markReplaced = (tx: Tx, ctx: Context, { id }: Rate) =>
  tx.update(billableRates).set({ replacedAt: sql`now()`, replacedBy: ctx.user.id }).where(and(eq(billableRates.id, id), eq(billableRates.workspaceId, ctx.workspace.id)));

/** The start a rate gets and the row it replaces: the one being corrected or moved, else the one with the same start. */
async function place(tx: Tx, ctx: Context, currency: string, { rateId, from }: RateInput): Promise<{ start: Date; replaces?: Rate } | Refusal> {
  const corrected = rateId ? await findRate(tx, ctx, currency, eq(billableRates.id, rateId)) : undefined;
  if (rateId && !corrected) return refuse("conflict", RATE_CHANGED);
  const start = startOf(ctx, from, corrected);
  if (!(start instanceof Date)) return start;
  const sameStart = await findRate(tx, ctx, currency, eq(billableRates.effectiveFrom, start));
  if (corrected && sameStart && sameStart.id !== corrected.id) return refuse("invalid", "Another rate already starts then. Change that one instead.", "from");
  return { start, replaces: corrected ?? sameStart };
}

/** Without `rateId`: adds a rate, or corrects the one with the same start. With it: corrects or moves that rate. */
export async function setRate(ctx: Context, _scope: RateScope, input: RateInput): Promise<RateResult> {
  return change(ctx, async (tx, currency) => {
    if (input.currency !== currency) return refuse("conflict", "The currency changed. Reload and check the rate.");
    const rate = parseMoney(input.rate, currency);
    if (!rate.ok) return refuse("invalid", rate.error, "rate");
    const placed = await place(tx, ctx, currency, input);
    if ("ok" in placed) return placed;
    if (placed.replaces) await markReplaced(tx, ctx, placed.replaces);
    await tx.insert(billableRates).values({ workspaceId: ctx.workspace.id, currency, rateMinor: rate.minor, effectiveFrom: placed.start, createdBy: ctx.user.id });
    return { ok: true };
  });
}

export async function removeRate(ctx: Context, _scope: RateScope, rateId: number): Promise<RateResult> {
  return change(ctx, async (tx, currency) => {
    const rate = await findRate(tx, ctx, currency, eq(billableRates.id, rateId));
    if (!rate) return refuse("conflict", RATE_CHANGED);
    await markReplaced(tx, ctx, rate);
    return { ok: true };
  });
}
