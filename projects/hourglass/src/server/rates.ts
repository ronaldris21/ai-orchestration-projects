import "server-only";
// Rules: docs/schema-contract.md, "Money".
import { and, desc, eq, isNull, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { billableRates, projects, workspaceCurrencyChanges, workspaceMembers, workspaces } from "@/db/schema";
import { line } from "@/lib/input";
import { CURRENCIES, parseMoney } from "@/lib/money";
import { addDays, localDate, startOfLocalDay } from "@/lib/time";
import type { Context } from "./context";
import type { Tx } from "./entry-refs";
import { canManageTeam } from "./roles";
import { EARLIEST_ENTRY_TIME } from "./time-entry-input";

/** Applies until the next one's `from`. `minor` is null for "no rate". */
export type Rate = { id: number; minor: number | null; from: Date };
/**
 * `rates`: the asked scope's own, in force, in the current currency, latest start first. `hasRates`: any scope has one.
 * `kept`: other currencies with a numbered rate in force, in any scope, sorted by code.
 */
export type Billing = { currency: string; rates: Rate[]; hasRates: boolean; kept: string[] };
export const rateScopeInput = z.union([z.strictObject({ projectId: z.guid() }), z.strictObject({ userId: line(100) })]).nullable();
/** A project, a person, or null for the workspace. */
export type RateScope = z.infer<typeof rateScopeInput>;
export type RateResult = { ok: true } | { ok: false; code: "forbidden" | "invalid" | "conflict" | "not_found"; error: string; field?: "rate" | "from" };

/** `from`: the currency the page showed. */
export const currencyChangeInput = z.strictObject({ workspaceId: line(36), from: line(3), to: line(3), confirmed: z.boolean() });
export type CurrencyResult = { ok: true } | { ok: false; code: "forbidden" | "invalid" | "conflict" | "confirm"; error: string };

type Refusal = Extract<RateResult, { ok: false }>;
const refuse = (code: Refusal["code"], error: string, field?: Refusal["field"]): Refusal => ({ ok: false, code, error, field });
const RATE_CHANGED = "This rate was changed. Reload.";

export const rateIdInput = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const civilDate = z.iso.date().refine((d) => addDays(d, 0) === d && d >= "2000-01-01" && d <= "2100-12-31");
/** `workspaceId`: the workspace the form showed, checked against the session's. `from`: a civil date in the caller's time zone, or the start of all time tracking. */
export const rateInput = z.object({
  workspaceId: line(36),
  rateId: z.coerce.number().pipe(rateIdInput).optional(),
  rate: line(64),
  currency: line(3),
  from: z.union([z.literal("beginning"), civilDate]),
});
type RateInput = z.infer<typeof rateInput>;

const inForce = (ctx: Context, currency: string): SQL | undefined =>
  and(eq(billableRates.workspaceId, ctx.workspace.id), eq(billableRates.currency, currency), isNull(billableRates.replacedAt));

type Target = { projectId: string | null; userId: string | null };
const WORKSPACE: Target = { projectId: null, userId: null };

/**
 * The columns of a caller's scope, once its project or person is found in the session's workspace: the database checks
 * neither. A malformed, missing and foreign id get one answer. `lock` keeps the row until the transaction ends.
 */
async function findTarget(db: Pick<Tx, "select">, ctx: Context, input: RateScope, { lock = false } = {}): Promise<Target | Refusal> {
  const missing = refuse("not_found", Object.hasOwn(Object(input), "projectId") ? "Project not found." : "Member not found.");
  const { success, data: scope } = rateScopeInput.safeParse(input);
  if (!success) return missing;
  if (!scope) return WORKSPACE;
  const query =
    "projectId" in scope
      ? db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, scope.projectId), eq(projects.workspaceId, ctx.workspace.id)))
      : db.select({ id: workspaceMembers.userId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, ctx.workspace.id), eq(workspaceMembers.userId, scope.userId)));
  const found = await (lock ? query.for("key share") : query);
  return found.length > 0 ? { ...WORKSPACE, ...scope } : missing;
}

/** One scope's own rates in force, latest start first. */
const ratesInForce = (db: Pick<Tx, "select">, ctx: Context, currency: string, { projectId, userId }: Target): Promise<Rate[]> =>
  db
    .select({ id: billableRates.id, minor: billableRates.rateMinor, from: billableRates.effectiveFrom })
    .from(billableRates)
    .where(
      and(
        inForce(ctx, currency),
        projectId === null ? isNull(billableRates.projectId) : eq(billableRates.projectId, projectId),
        userId === null ? isNull(billableRates.userId) : eq(billableRates.userId, userId),
      ),
    )
    .orderBy(desc(billableRates.effectiveFrom));

/** Rates with a number, in force, in one currency. */
type RateCounts = { workspace: number; project: number; member: number };
const NO_RATES: RateCounts = { workspace: 0, project: 0, member: 0 };
const total = ({ workspace, project, member }: RateCounts): number => workspace + project + member;

/** A currency with any rate in force is a key, also when all of them are empty ("no rate"), which are never counted. */
async function countRates(db: Pick<Tx, "select">, ctx: Context): Promise<Map<string, RateCounts>> {
  const numbered = (scope: SQL) => sql`count(${billableRates.rateMinor}) filter (where ${scope})`.mapWith(Number);
  const rows = await db
    .select({
      currency: billableRates.currency,
      workspace: numbered(sql`num_nonnulls(${billableRates.projectId}, ${billableRates.userId}) = 0`),
      project: numbered(sql`${billableRates.projectId} is not null`),
      member: numbered(sql`${billableRates.userId} is not null`),
    })
    .from(billableRates)
    .where(and(eq(billableRates.workspaceId, ctx.workspace.id), isNull(billableRates.replacedAt)))
    .groupBy(billableRates.currency);
  return new Map(rows.map(({ currency, ...counts }) => [currency, counts]));
}

/** Null for a member. A caller that needs its currency and rows from one snapshot passes its repeatable-read transaction. */
export async function readCurrency(db: Pick<Tx, "select">, ctx: Context): Promise<string | null> {
  if (!canManageTeam(ctx.role)) return null;
  const [workspace] = await db.select({ currency: workspaces.currency }).from(workspaces).where(eq(workspaces.id, ctx.workspace.id));
  return workspace?.currency ?? null;
}

/** Null for a member, who never learns a rate or the currency, and for a project or person not in this workspace. */
export async function getBilling(ctx: Context, scope: RateScope = null): Promise<Billing | null> {
  const db = getDb();
  const currency = await readCurrency(db, ctx);
  if (currency === null) return null;
  const target = await findTarget(db, ctx, scope);
  if ("ok" in target) return null;
  const rates = await ratesInForce(db, ctx, currency, target);
  const counts = await countRates(db, ctx);
  const kept = [...counts].filter(([code, inCode]) => code !== currency && total(inCode) > 0).map(([code]) => code);
  return { currency, rates, hasRates: counts.has(currency), kept: kept.sort() };
}

type Forbidden = { ok: false; code: "forbidden"; error: string };

/** Runs a manager's change with the workspace row locked, so changes to its rates and currency run one at a time. NO KEY UPDATE lets a new entry's foreign-key check on the row through. */
async function change<T>(ctx: Context, run: (tx: Tx, currency: string) => Promise<T>): Promise<T | Forbidden> {
  const forbidden: Forbidden = { ok: false, code: "forbidden", error: "Only owners and admins can change workspace settings." };
  if (!canManageTeam(ctx.role)) return forbidden;
  return getDb().transaction(async (tx) => {
    const [workspace] = await tx.select({ currency: workspaces.currency }).from(workspaces).where(eq(workspaces.id, ctx.workspace.id)).for("no key update");
    return workspace ? run(tx, workspace.currency) : forbidden;
  });
}

const startsOn = ({ from }: Rate, start: RateInput["from"], zone: string): boolean =>
  start === "beginning" ? from.getTime() === EARLIEST_ENTRY_TIME.getTime() : localDate(from, zone) === start;

function newStart(from: RateInput["from"], zone: string): Date | Refusal {
  if (from === "beginning") return EARLIEST_ENTRY_TIME;
  if (from > localDate(new Date(), zone)) return refuse("invalid", "A rate can't start in the future.", "from");
  const start = startOfLocalDay(from, zone);
  if (localDate(start, zone) !== from) return refuse("invalid", "Your time zone skipped that date. Pick another one.", "from");
  return start < EARLIEST_ENTRY_TIME ? refuse("invalid", "That date is too early. Choose “From the beginning” instead.", "from") : start;
}

/** `now()` is the transaction's time, which a successor's `created_at` shares: that tells a move from a removal. */
const markReplaced = (tx: Tx, ctx: Context, { id }: Rate) =>
  tx.update(billableRates).set({ replacedAt: sql`now()`, replacedBy: ctx.user.id }).where(and(eq(billableRates.id, id), eq(billableRates.workspaceId, ctx.workspace.id)));

/** The start a rate gets and the row it replaces. A date the caller's list already shows keeps its stored instant, whatever zone it was set in. */
function place(rates: Rate[], { rateId, from }: RateInput, zone: string): { start: Date; replaces?: Rate } | Refusal {
  const corrected = rates.find((rate) => rate.id === rateId);
  if (rateId && !corrected) return refuse("conflict", RATE_CHANGED);
  const shown = [corrected, ...rates].find((rate) => rate && startsOn(rate, from, zone));
  if (corrected && shown && shown !== corrected) return refuse("invalid", "Another rate already starts then. Change that one instead.", "from");
  const start = shown?.from ?? newStart(from, zone);
  return start instanceof Date ? { start, replaces: corrected ?? shown } : start;
}

/** Without `rateId`: adds a rate, or corrects the one with the same start. With it: corrects or moves that rate. */
export async function setRate(ctx: Context, scope: RateScope, input: RateInput): Promise<RateResult> {
  return change(ctx, async (tx, currency) => {
    if (input.workspaceId !== ctx.workspace.id) return refuse("conflict", `You're now in ${ctx.workspace.name}, so this rate wasn't saved. Reload the page to see that workspace's rates.`);
    if (input.currency !== currency) return refuse("conflict", "The currency changed. Reload and check the rate.");
    const target = await findTarget(tx, ctx, scope, { lock: true });
    if ("ok" in target) return target;
    const rate = parseMoney(input.rate, currency);
    if (!rate.ok) return refuse("invalid", rate.error, "rate");
    const placed = place(await ratesInForce(tx, ctx, currency, target), input, ctx.user.timezone);
    if ("ok" in placed) return placed;
    if (placed.replaces) await markReplaced(tx, ctx, placed.replaces);
    await tx.insert(billableRates).values({ ...target, workspaceId: ctx.workspace.id, currency, rateMinor: rate.minor, effectiveFrom: placed.start, createdBy: ctx.user.id });
    return { ok: true };
  });
}

export async function removeRate(ctx: Context, scope: RateScope, rateId: number): Promise<RateResult> {
  return change(ctx, async (tx, currency) => {
    const target = await findTarget(tx, ctx, scope, { lock: true });
    if ("ok" in target) return target;
    const rate = (await ratesInForce(tx, ctx, currency, target)).find(({ id }) => id === rateId);
    if (!rate) return refuse("conflict", RATE_CHANGED);
    await markReplaced(tx, ctx, rate);
    return { ok: true };
  });
}

const rateCount = (n: number): string => `${n} ${n === 1 ? "rate" : "rates"}`;
const scopeCount = (n: number, one: string, many: string): string | false => n > 0 && `${n} for ${n === 1 ? one : many}`;

function stopSentence(from: string, stops: RateCounts): string | false {
  const n = total(stops);
  const scopes = [scopeCount(stops.workspace, "the workspace", "the workspace"), scopeCount(stops.project, "a project", "projects"), scopeCount(stops.member, "a person", "people")];
  return n > 0 && `${rateCount(n)} in ${from} ${n === 1 ? "stops" : "stop"} applying: ${scopes.filter(Boolean).join(", ")}.`;
}

function applySentences(to: string, stops: RateCounts, applies: RateCounts): (string | false)[] {
  const n = total(applies);
  if (n === 0) return [`Time has no amount until you set a rate in ${to}.`];
  return [
    `${rateCount(n)} in ${to} ${n === 1 ? "applies" : "apply"} again.`,
    `Time without a ${to} rate has no amount.`,
    stops.project + stops.member > 0 && applies.workspace > 0 && `Projects and people without a ${to} rate use the workspace's ${to} rate.`,
  ];
}

/** What a change does to amounts, for the person to confirm. */
const currencyQuestion = (from: string, to: string, stops: RateCounts, applies: RateCounts): string =>
  [
    stopSentence(from, stops),
    ...applySentences(to, stops, applies),
    "Amounts on time already tracked change too, so they may differ from reports you have sent. Nothing is converted.",
    total(stops) > 0 && `Changing back to ${from} brings its rates back.`,
  ]
    .filter(Boolean)
    .join(" ");

const refuseChange = (code: "invalid" | "conflict" | "confirm", error: string): CurrencyResult => ({ ok: false, code, error });

/** Changes which rates apply, to past time too: it converts and edits none. Asks first when a rate with a number is involved. */
export async function setCurrency(ctx: Context, { workspaceId, from, to, confirmed }: z.infer<typeof currencyChangeInput>): Promise<CurrencyResult> {
  return change(ctx, async (tx, currency): Promise<CurrencyResult> => {
    if (workspaceId !== ctx.workspace.id) return refuseChange("conflict", `You're now in ${ctx.workspace.name}, so the currency wasn't changed. Reload the page to see that workspace's settings.`);
    if (from !== currency) return refuseChange("conflict", `The currency was already changed to ${currency}. Reload the page.`);
    if (!CURRENCIES.includes(to)) return refuseChange("invalid", "Pick a currency from the list.");
    if (to === currency) return { ok: true };
    if (!confirmed) {
      const counts = await countRates(tx, ctx);
      const [stops, applies] = [counts.get(currency) ?? NO_RATES, counts.get(to) ?? NO_RATES];
      if (total(stops) + total(applies) > 0) return refuseChange("confirm", currencyQuestion(currency, to, stops, applies));
    }
    await tx.insert(workspaceCurrencyChanges).values({ workspaceId: ctx.workspace.id, fromCurrency: currency, toCurrency: to, changedBy: ctx.user.id });
    await tx.update(workspaces).set({ currency: to }).where(eq(workspaces.id, ctx.workspace.id));
    return { ok: true };
  });
}
