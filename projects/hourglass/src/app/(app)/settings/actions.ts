"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/server/context";
import { rateIdInput, rateInput, type RateResult, removeRate, setRate } from "@/server/rates";

export async function setDefaultRateAction(form: FormData): Promise<RateResult> {
  const ctx = await getContext();
  // Not `field()`: it answers " " for a value it refuses, and a blank rate means "no rate".
  const fields = form instanceof FormData ? Object.fromEntries(form) : {};
  const input = rateInput.safeParse({ ...fields, from: fields.starts === "beginning" ? "beginning" : fields.date });
  if (!input.success) {
    if (input.error.issues.some((issue) => issue.path[0] === "from")) return { ok: false, code: "invalid", error: "Pick a date from 2000 on.", field: "from" };
    return { ok: false, code: "invalid", error: "Enter a number like 50 or 50.25.", field: "rate" };
  }
  const result = await setRate(ctx, null, input.data);
  revalidatePath("/settings");
  return result;
}

export async function removeDefaultRateAction(rateId: number): Promise<RateResult> {
  const ctx = await getContext();
  const id = rateIdInput.safeParse(rateId);
  if (!id.success) return { ok: false, code: "invalid", error: "Rate not found." };
  const result = await removeRate(ctx, null, id.data);
  revalidatePath("/settings");
  return result;
}
