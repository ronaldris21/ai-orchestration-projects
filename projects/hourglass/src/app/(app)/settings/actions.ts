"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/server/context";
import { rateIdInput, rateInput, type RateResult, removeRate, setCurrency, setRate } from "@/server/rates";

/** Not `field()`: it answers " " for a value it refuses, and a blank rate means "no rate". */
const raw = (form: FormData, name: string) => (form instanceof FormData ? (form.get(name) ?? undefined) : undefined);

function refreshed(result: RateResult): RateResult {
  if (result.ok) revalidatePath("/settings");
  return result;
}

export async function setCurrencyAction(form: FormData): Promise<RateResult> {
  const ctx = await getContext();
  return refreshed(await setCurrency(ctx, { currency: raw(form, "currency"), confirmed: raw(form, "confirmed") === "yes" }));
}

export async function setDefaultRateAction(form: FormData): Promise<RateResult> {
  const ctx = await getContext();
  const input = rateInput.safeParse({
    rateId: raw(form, "rateId"),
    rate: raw(form, "rate"),
    currency: raw(form, "currency"),
    from: raw(form, "starts") === "beginning" ? "beginning" : raw(form, "date"),
  });
  if (input.success) return refreshed(await setRate(ctx, null, input.data));
  const badDate = input.error.issues.some((issue) => issue.path[0] === "from");
  return { ok: false, code: "invalid", ...(badDate ? { error: "Pick a date from 2000 on.", field: "from" } : { error: "Enter a number like 50 or 50.25.", field: "rate" }) };
}

export async function removeDefaultRateAction(form: FormData): Promise<RateResult> {
  const ctx = await getContext();
  const rateId = rateIdInput.safeParse(raw(form, "rateId"));
  if (!rateId.success) return { ok: false, code: "invalid", error: "Rate not found." };
  return refreshed(await removeRate(ctx, null, rateId.data));
}
