"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { tooMany } from "@/lib/too-many-attempts";
import { deleteMyAccount, type Listed } from "@/server/account-deletion";
import { getSession } from "@/server/context";
import { clientIp, field } from "@/server/request";
import { clearSessionCookie } from "@/server/session-cookie";

export type DeleteState = { error: string; wrongPassword?: boolean } | undefined;

const PAGE = "/account/delete";
const LOGIN = `/login?next=${encodeURIComponent(PAGE)}`;

const REFUSALS = {
  "page-outdated": "Your account was not deleted: this page was out of date. Check the account and the workspaces it names now, then try again.",
  "wrong-password": "That password is not correct.",
  "not-available": "An account can't be deleted here yet.",
  busy: "Something else was changing your account. Try again.",
  "owns-shared": "Your account was not deleted: other people work in a workspace you own.",
};

/** What the page said, in its hidden fields. 10,000 ids are more than a request has room for. */
const listedFields = z.object({ account: z.string().min(1).max(64), goes: z.array(z.guid()).max(10_000) }) satisfies z.ZodType<Listed>;

/** Deletes the caller's own account, if it is the one the page named. The server decides again what goes. */
export async function deleteAccountAction(_prev: DeleteState, form: FormData): Promise<DeleteState> {
  const s = await getSession();
  if (!s) redirect(LOGIN);
  const listed = listedFields.safeParse(form instanceof FormData ? { account: form.get("account"), goes: form.getAll("goes") } : null);
  const res = listed.success
    ? await deleteMyAccount(s, field(form, "password"), listed.data, { headers: await headers(), ip: await clientIp() })
    : ({ ok: false, code: "page-outdated" } as const);
  if (res.ok) {
    await clearSessionCookie();
    redirect("/account/deleted");
  }
  if ("retryAfter" in res) return { error: tooMany("failed attempts", res.retryAfter) };
  if (res.code === "session-ended") redirect(LOGIN);
  // The page is out of date: drawn again, it names the account and the workspaces as they are now.
  if (res.code === "owns-shared" || res.code === "page-outdated") revalidatePath(PAGE);
  return { error: REFUSALS[res.code], wrongPassword: res.code === "wrong-password" };
}
