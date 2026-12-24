"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/server/context";
import { rateIdInput, rateInput, type RateResult, removeRate, setRate } from "@/server/rates";

const INVALID = { from: "Pick a date from 2000 on.", rate: "Enter a number like 50 or 50.25." };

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
  // A refused form stays as it was: a refresh could show another workspace's rates around it.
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
