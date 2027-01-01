"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/server/context";
import { currencyChangeInput, type CurrencyResult, rateIdInput, rateInput, type RateResult, removeRate, setCurrency, setRate } from "@/server/rates";

const INVALID = { from: "Pick a date from 2000 on.", rate: "Enter a number like 50." };

export async function setDefaultRateAction(form: FormData): Promise<RateResult> {
  const ctx = await getContext();
  // Not `field()`: it answers " " for a value it refuses, and a blank rate means "no rate".
  const fields = form instanceof FormData ? Object.fromEntries(form) : {};
  const input = rateInput.safeParse({ ...fields, from: fields.starts === "beginning" ? "beginning" : fields.date });
  if (!input.success) {
    const field = (["from", "rate"] as const).find((name) => input.error.issues.some((issue) => issue.path[0] === name));
    return { ok: false, code: "invalid", error: field ? INVALID[field] : "Reload the page and try again.", field };
  }
  const result = await setRate(ctx, null, input.data);
  // A refused form stays as it was: after a refresh with a new currency it would be drawn empty, without the words.
  if (result.ok) revalidatePath("/settings");
  return result;
}

export async function removeDefaultRateAction(rateId: number): Promise<RateResult> {
  const ctx = await getContext();
  const id = rateIdInput.safeParse(rateId);
  if (!id.success) return { ok: false, code: "invalid", error: "Rate not found." };
  const result = await removeRate(ctx, null, id.data);
  if (result.ok) revalidatePath("/settings");
  return result;
}

export async function setCurrencyAction(input: unknown): Promise<CurrencyResult> {
  const ctx = await getContext();
  const parsed = currencyChangeInput.safeParse(input);
  if (!parsed.success) {
    const unlisted = parsed.error.issues.some((issue) => issue.path[0] === "to");
    return { ok: false, code: "invalid", error: unlisted ? "Pick a currency from the list." : "Reload the page and try again." };
  }
  const result = await setCurrency(ctx, parsed.data);
  if (result.ok) revalidatePath("/settings");
  return result;
}
