"use server";

import { revalidatePath } from "next/cache";
import { type Context, getContext } from "@/server/context";
import { type RateView, readRateView } from "@/server/rate-view";
import { currencyChangeInput, type CurrencyResult, rateIdInput, rateInput, type RateResult, type RateScope, rateScopeInput, removeRate, setCurrency, setRate } from "@/server/rates";

/** The scope's rates as they are now, or why the call was refused. */
export type RateAnswer = { ok: true; view: RateView } | Extract<RateResult, { ok: false }>;

const RELOAD = "Reload the page and try again.";
const INVALID = { from: "Pick a date from 2000 on.", rate: "Enter a number like 50." };
/** For a scope that is missing or malformed. It never means the workspace: that would change everybody's rate. */
const BAD_SCOPE: RateAnswer = { ok: false, code: "invalid", error: RELOAD };

/** One answer for a member and for a project or person that is not in this workspace. */
async function viewOf(ctx: Context, scope: RateScope): Promise<RateAnswer> {
  const view = await readRateView(ctx, scope);
  return view ? { ok: true, view } : { ok: false, code: "not_found", error: "You can't see these rates, or they are gone. Reload the page." };
}

function pageOf(scope: RateScope): string {
  if (!scope) return "/settings";
  return "projectId" in scope ? "/projects" : "/team";
}

/** Refreshes nothing after a refusal: a refused form stays as it was, and a refresh with a new currency would draw it empty, without the words. */
async function answer(ctx: Context, scope: RateScope, result: RateResult): Promise<RateAnswer> {
  if (!result.ok) return result;
  revalidatePath(pageOf(scope));
  return viewOf(ctx, scope);
}

export async function readRatesAction(scope: unknown): Promise<RateAnswer> {
  const ctx = await getContext();
  const of = rateScopeInput.safeParse(scope);
  return of.success ? viewOf(ctx, of.data) : BAD_SCOPE;
}

export async function setRateAction(scope: unknown, form: FormData): Promise<RateAnswer> {
  const ctx = await getContext();
  const of = rateScopeInput.safeParse(scope);
  if (!of.success) return BAD_SCOPE;
  // Not `field()`: it answers " " for a value it refuses, and a blank rate means "no rate".
  const fields = form instanceof FormData ? Object.fromEntries(form) : {};
  const input = rateInput.safeParse({ ...fields, from: fields.starts === "beginning" ? "beginning" : fields.date });
  if (!input.success) {
    const field = (["from", "rate"] as const).find((name) => input.error.issues.some((issue) => issue.path[0] === name));
    return { ok: false, code: "invalid", error: field ? INVALID[field] : RELOAD, field };
  }
  return answer(ctx, of.data, await setRate(ctx, of.data, input.data));
}

export async function removeRateAction(scope: unknown, rateId: number): Promise<RateAnswer> {
  const ctx = await getContext();
  const of = rateScopeInput.safeParse(scope);
  if (!of.success) return BAD_SCOPE;
  const id = rateIdInput.safeParse(rateId);
  if (!id.success) return { ok: false, code: "invalid", error: "Rate not found." };
  return answer(ctx, of.data, await removeRate(ctx, of.data, id.data));
}

export async function setCurrencyAction(input: unknown): Promise<CurrencyResult> {
  const ctx = await getContext();
  const parsed = currencyChangeInput.safeParse(input);
  if (!parsed.success) {
    const unlisted = parsed.error.issues.some((issue) => issue.path[0] === "to");
    return { ok: false, code: "invalid", error: unlisted ? "Pick a currency from the list." : RELOAD };
  }
  const result = await setCurrency(ctx, parsed.data);
  if (result.ok) revalidatePath("/settings");
  return result;
}
