"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { loginHref } from "@/lib/action-failure";
import { tooMany } from "@/lib/too-many-attempts";
import { deleteMyAccount } from "@/server/account-deletion";
import { getSession } from "@/server/context";
import { clientIp, field } from "@/server/request";
import { clearSessionCookie } from "@/server/session-cookie";

export type DeleteState = { error: string } | undefined;

const PAGE = "/account/delete";

const REFUSALS = {
  "wrong-password": "That password is not correct.",
  busy: "Something else was changing your account. Try again.",
  "owns-shared": "Your account was not deleted: other people work in a workspace you own.",
};

/** Deletes the caller's own account. The server decides again what goes: what the page listed is only information. */
export async function deleteAccountAction(_prev: DeleteState, form: FormData): Promise<DeleteState> {
  const s = await getSession();
  if (!s) redirect(loginHref(PAGE));
  const res = await deleteMyAccount(s, field(form, "password"), { headers: await headers(), ip: await clientIp() });
  if (res.ok) {
    await clearSessionCookie();
    redirect("/account/deleted");
  }
  if ("retryAfter" in res) return { error: tooMany("failed attempts", res.retryAfter) };
  if (res.code === "session-ended") redirect(loginHref(PAGE));
  // The lists on the page are out of date: it then says which workspace and what to do.
  if (res.code === "owns-shared") revalidatePath(PAGE);
  return { error: REFUSALS[res.code] };
}
