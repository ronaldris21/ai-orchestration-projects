import "server-only";
// Deletes an account (CLK-447). The `user` row stays, emptied, because a team's entries point to it; what opens the
// account, and every membership, goes. All in one transaction: a refusal or an error leaves everything as it was.
// Lock order: docs/schema-contract.md, "Money". Threats and tests: docs/security.md, "Deleting an account".
import { APIError } from "better-auth/api";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { beforePersonLeaves, lockPersonWork } from "@/config/privacy";
import { type Executor, getDb, type Tx } from "@/db/client";
import { account, session, user, verification, workspaceInvites, workspaceMembers, workspaces } from "@/db/schema";
import { accountDeletedLine, sanitizeError } from "@/lib/error-log";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { PASSWORD_MAX } from "@/lib/login-input";
import { getAuth } from "./auth";
import type { CheckedPassword } from "./auth-password";
import type { Session } from "./context";
import { dropWaitingMail } from "./mailer";
import { checkLogin } from "./rate-limit";
import type { PasswordChangeDeps } from "./sessions";
import { signIn } from "./sign-in-methods";
import { liveWorkspace } from "./workspaces";

/** `others`: how many people besides the owner. */
export type OwnedWorkspace = { id: string; name: string; others: number };
export type DeletionPlan = { blocking: OwnedWorkspace[]; goes: OwnedWorkspace[]; stays: { id: string; name: string }[] };

/** What a deletion would do now. Hidden workspaces are left out. */
export async function planAccountDeletion(ex: Executor, userId: string): Promise<DeletionPlan> {
  const rows = await ex
    .select({
      id: workspaces.id,
      name: workspaces.name,
      held: workspaceMembers.role,
      others: sql<number>`(select count(*)::int from workspace_members o where o.workspace_id = ${workspaces.id} and o.user_id <> ${userId})`,
    })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(and(eq(workspaceMembers.userId, userId), liveWorkspace()))
    .orderBy(asc(workspaces.name), asc(workspaces.id));
  const owned = rows.filter((w) => w.held === "owner").map(({ id, name, others }) => ({ id, name, others }));
  return {
    blocking: owned.filter((w) => w.others > 0),
    goes: owned.filter((w) => w.others === 0),
    stays: rows.filter((w) => w.held !== "owner").map(({ id, name }) => ({ id, name })),
  };
}

/** What the page of the signed-in person lists before they decide. */
export const myDeletionPlan = (s: Session): Promise<DeletionPlan> => planAccountDeletion(getDb(), s.user.id);

/** What the page named before the press: whose account, and the ids of the workspaces that go. Only compared, never used to choose what is deleted. */
export type Listed = { account: string; goes: string[] };

const unlisted = (plan: DeletionPlan, listed: Listed): boolean => plan.goes.some((w) => !listed.goes.includes(w.id));

/**
 * "page-outdated": the page named another account, or not every workspace that would go. "session-ended": the session
 * or the password changed meanwhile. "busy": something else held the same rows; try again.
 */
export type DeleteAccountResult =
  | { ok: true }
  | { ok: false; code: "page-outdated" | "wrong-password" | "session-ended" | "busy" | "not-available" }
  | { ok: false; code: "owns-shared"; workspaces: OwnedWorkspace[] }
  | { ok: false; retryAfter: number };

/** Thrown out of the transaction, so that what it had done is rolled back. */
class Refused extends Error {
  constructor(readonly result: DeleteAccountResult) {
    super("account deletion refused");
  }
}
/** A membership came in after the locks were taken. */
class StartOver extends Error {}

type Proof = { userId: string; sessionId: string; accountId: string; verifiedHash: string; listed: Listed };

const LOCK_TIMEOUT = "5s";
const MAX_TRIES = 3;
/** SQLSTATE of a lock that took too long and of a deadlock. */
const HELD_UP = ["55P03", "40P01"];

/**
 * Every lock but the last, in the order all code takes them. Returns what it locked. The running work is ended
 * before the person's own row is locked, because a request that holds it may still need that row.
 */
async function lockAround(tx: Tx, me: string): Promise<{ memberships: string[]; invites: { id: string; workspaceId: string }[] }> {
  await lockPersonWork(tx, me);
  const mine = eq(workspaceMembers.userId, me);
  const owned = tx.select({ id: workspaceMembers.workspaceId }).from(workspaceMembers).where(and(mine, eq(workspaceMembers.role, "owner")));
  await tx.select({ id: workspaces.id }).from(workspaces).where(inArray(workspaces.id, owned)).orderBy(asc(workspaces.id)).for("no key update");
  const memberships = await tx.select({ id: workspaceMembers.workspaceId }).from(workspaceMembers).where(mine).orderBy(asc(workspaceMembers.workspaceId)).for("update");
  const address = sql`(select lower(${user.email}) from ${user} where ${user.id} = ${me})`;
  const invites = await tx.select({ id: workspaceInvites.id, workspaceId: workspaceInvites.workspaceId }).from(workspaceInvites).where(eq(workspaceInvites.email, address)).orderBy(asc(workspaceInvites.id)).for("update");
  const [clock] = await tx.execute<{ now: string | Date }>(sql`select clock_timestamp() as now`);
  await beforePersonLeaves(tx, me, new Date(clock!.now));
  return { memberships: memberships.map((m) => m.id), invites };
}

/** Locks the person's row. From here nothing that points to them can be inserted, so the memberships read after it are all there are. */
async function lockPerson(tx: Tx, me: string, locked: string[]): Promise<{ email: string }> {
  const [person] = await tx.select({ email: user.email }).from(user).where(and(eq(user.id, me), isNull(user.deletedAt))).for("update");
  if (!person) throw new Refused({ ok: false, code: "session-ended" });
  const now = await tx.select({ id: workspaceMembers.workspaceId }).from(workspaceMembers).where(eq(workspaceMembers.userId, me));
  if (now.some((m) => !locked.includes(m.id))) throw new StartOver();
  return person;
}

/** Everything that opens the account. Refused unless the password that was checked and the caller's session are still there. */
async function deleteCredentials(tx: Tx, { userId, sessionId, accountId, verifiedHash }: Proof, email: string): Promise<void> {
  const checked = await tx
    .delete(account)
    .where(and(eq(account.id, accountId), eq(account.userId, userId), eq(account.password, verifiedHash)))
    .returning({ id: account.id });
  await tx.delete(account).where(eq(account.userId, userId));
  const ended = await tx.delete(session).where(eq(session.userId, userId)).returning({ id: session.id });
  if (checked.length === 0 || !ended.some((s) => s.id === sessionId)) throw new Refused({ ok: false, code: "session-ended" });
  await tx.delete(verification).where(or(eq(verification.value, userId), eq(verification.identifier, email)));
}

/** The same row for everybody but the id, the dates and the four characters that tell two deleted people apart. */
const emptied = (userId: string) => ({
  name: `Deleted person ${userId.slice(0, 4)}`,
  email: `deleted-${crypto.randomUUID()}@deleted.invalid`,
  emailVerified: false,
  mustConfirmEmail: false,
  image: null,
  timezone: "UTC",
  ...DEFAULT_PREFERENCES,
  deletedAt: sql`now()`,
});

async function deleteIn(tx: Tx, proof: Proof): Promise<void> {
  const me = proof.userId;
  await tx.execute(sql`select set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`);
  const locked = await lockAround(tx, me);
  const { email } = await lockPerson(tx, me, locked.memberships);
  const plan = await planAccountDeletion(tx, me);
  const { blocking, goes } = plan;
  if (blocking.length > 0) throw new Refused({ ok: false, code: "owns-shared", workspaces: blocking });
  if (unlisted(plan, proof.listed)) throw new Refused({ ok: false, code: "page-outdated" });
  await deleteCredentials(tx, proof, email);
  await dropWaitingMail(tx, email);
  // A minute ahead: the purge never meets a workspace whose deletion is not committed yet.
  await tx.update(workspaces).set({ purgeAt: sql`now() + interval '1 minute'` }).where(inArray(workspaces.id, goes.map((w) => w.id)));
  const invites = { ids: locked.invites.map((i) => i.id), workspaces: locked.invites.map((i) => i.workspaceId) };
  await tx.delete(workspaceInvites).where(and(inArray(workspaceInvites.workspaceId, invites.workspaces), inArray(workspaceInvites.id, invites.ids)));
  await tx.delete(workspaceMembers).where(and(inArray(workspaceMembers.workspaceId, locked.memberships), eq(workspaceMembers.userId, me)));
  await tx.update(user).set(emptied(me)).where(eq(user.id, me));
}

async function deletePerson(proof: Proof): Promise<DeleteAccountResult> {
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    try {
      await getDb().transaction((tx) => deleteIn(tx, proof), { isolationLevel: "read committed" });
      return { ok: true };
    } catch (err) {
      if (err instanceof Refused) return err.result;
      if (HELD_UP.includes(sanitizeError(err).pgCode ?? "")) break;
      if (!(err instanceof StartOver)) throw err;
    }
  }
  return { ok: false, code: "busy" };
}

type Checked = CheckedPassword | { outcome: "ended" };

/** A 401 means the session ended before the password was checked, so it is no failed attempt. */
async function checkPassword(password: string, headers: Headers): Promise<Checked> {
  try {
    return await getAuth().api.checkPassword({ body: { password }, headers });
  } catch (err) {
    if (err instanceof APIError && err.statusCode === 401) return { outcome: "ended" };
    throw err;
  }
}

/**
 * Deletes the caller's own account for good, after checking their password again in the login limiter's budget.
 * Anything but `ok: true` changed nothing. Whose account it is comes from the session; `listed` can only refuse.
 */
export async function deleteMyAccount(s: Session, password: string, listed: Listed, deps: PasswordChangeDeps): Promise<DeleteAccountResult> {
  // Nothing else proves who is asking yet: CLK-468 part c.
  if (!signIn().password.on) return { ok: false, code: "not-available" };
  // Before the password: two accounts can share one (another tab may have signed in). Asked again under the locks.
  if (listed.account !== s.user.id || unlisted(await myDeletionPlan(s), listed)) return { ok: false, code: "page-outdated" };
  // Never anybody's password, so it is not hashed and the limiter doesn't count it.
  if (password.length === 0 || password.length > PASSWORD_MAX) return { ok: false, code: "wrong-password" };
  let checked: Checked = { outcome: "wrong" };
  const attempt = async () => {
    checked = await checkPassword(password, deps.headers);
    return checked.outcome !== "wrong";
  };
  const verdict = await (deps.guard ?? checkLogin).run(deps.ip, s.user.email, attempt, deps.now);
  if ("retryAfter" in verdict) return { ok: false, retryAfter: verdict.retryAfter };
  return finish(s, checked, listed);
}

async function finish(s: Session, checked: Checked, listed: Listed): Promise<DeleteAccountResult> {
  if (checked.outcome === "wrong") return { ok: false, code: "wrong-password" };
  if (checked.outcome === "ended") return { ok: false, code: "session-ended" };
  const result = await deletePerson({ userId: s.user.id, sessionId: s.sessionId, accountId: checked.accountId, verifiedHash: checked.verifiedHash, listed });
  if (result.ok) {
    const app = { version: process.env.APP_VERSION ?? "unknown", env: process.env.APP_ENV ?? "unknown" };
    process.stderr.write(`${accountDeletedLine({ userId: s.user.id, now: new Date(), app })}\n`);
  }
  return result;
}
