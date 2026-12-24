// CLK-352: a settings change is judged by the role held when it is saved, not by the one the request started with.
// Date is not faked here: `untilBlockedBy` gives up by the clock, so a frozen one would leave a wrong change unnoticed.
import postgres from "postgres";
import { afterAll, describe, expect, inject, it } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import type { Context } from "@/server/context";
import type { RateScope } from "@/server/rates";
import { untilBlockedBy } from "./helpers/barrier";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

const { removeRate, setCurrency, setRate } = await import("@/server/rates");
const { changeRole, removeMember, renameWorkspace } = await import("@/server/members");
const { getDb } = await import("@/db/client");

// One connection holds the lock, the other watches. The app's calls go through getDb(), which cuts a statement at 15 s.
const sql = postgres(url, { max: 2, onnotice: () => {} });
afterAll(() => sql.end());

const REFUSAL = "Only owners and admins can change workspace settings.";

type Role = Context["role"];

/**
 * A workspace of this test's own: an owner, an admin, a member, a project and one workspace rate. Ids start with a
 * chosen letter, because membership rows are locked in user_id order.
 */
async function fixture({ ownerFirst = true } = {}) {
  const tag = crypto.randomUUID();
  const ids = { owner: `${ownerFirst ? "a" : "b"}-${tag}`, admin: `${ownerFirst ? "b" : "a"}-${tag}`, member: `c-${tag}` };
  const [{ id: ws }] = await sql<{ id: string }[]>`insert into workspaces (name) values ('Roles Co') returning id`;
  for (const [role, id] of Object.entries(ids)) {
    await sql`insert into "user" (id, name, email) values (${id}, 'Person', ${`${id}@example.test`})`;
    await sql`insert into workspace_members (workspace_id, user_id, role) values (${ws}, ${id}, ${role})`;
  }
  const [{ id: projectId }] = await sql<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${ws}, 'Site', '#0ea5e9') returning id`;
  const [rate] = await sql<{ id: string }[]>`
    insert into billable_rates (workspace_id, currency, rate_minor, effective_from) values (${ws}, 'USD', 5000, '2026-01-01Z') returning id`;

  const as = (role: Role & keyof typeof ids): Context => ({
    user: { id: ids[role], name: role, email: `${ids[role]}@example.test`, timezone: "UTC", prefs: DEFAULT_PREFERENCES },
    workspace: { id: ws, name: "Roles Co" },
    role,
    sessionId: "s",
  });
  return { ws, ids, projectId, rateId: Number(rate!.id), owner: as("owner"), admin: as("admin") };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

const add = (fx: Fixture, scope: RateScope) => setRate(fx.admin, scope, { workspaceId: fx.ws, rate: "60", from: "2026-07-01", currency: "USD" });
const toEuro = (fx: Fixture, confirmed: boolean) => setCurrency(fx.admin, { workspaceId: fx.ws, from: "USD", to: "EUR", confirmed });

/** Everything a settings change can write, for one workspace. */
const state = async (ws: string) => ({
  workspace: [...(await sql`select name, currency from workspaces where id = ${ws}`)],
  rates: [...(await sql`select * from billable_rates where workspace_id = ${ws} order by id`)],
  history: [...(await sql`select * from workspace_currency_changes where workspace_id = ${ws} order by id`)],
});
const rolesOf = async (ws: string) => new Map((await sql<{ user_id: string; role: Role }[]>`select user_id, role from workspace_members where workspace_id = ${ws}`).map((r) => [r.user_id, r.role]));
const memberRow = (ws: string, userId: string) => sql`select 1 from workspace_members where workspace_id = ${ws} and user_id = ${userId} for update nowait`;

/**
 * Runs `hold` in an open transaction, starts `change`, and once the change waits for that transaction runs
 * `whileWaiting`, then commits. The change is kept outside the callback: returned from it, it would wait for itself.
 */
async function whileHeld<T>(
  hold: (tx: postgres.TransactionSql) => Promise<unknown>,
  change: () => Promise<T>,
  whileWaiting?: (changePid: number) => Promise<void>,
): Promise<T> {
  let pending: Promise<T> | undefined;
  await sql.begin(async (holder) => {
    await hold(holder);
    const [me] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
    pending = change();
    pending.catch(() => {}); // awaited below
    const [changePid] = await untilBlockedBy(sql, me!.pid, 1);
    await whileWaiting?.(changePid!);
  });
  return pending!;
}

const holdWorkspace = (ws: string) => (tx: postgres.TransactionSql) => tx`select 1 from workspaces where id = ${ws} for no key update`;
const holdMember = (ws: string, userId: string) => (tx: postgres.TransactionSql) => tx`select 1 from workspace_members where workspace_id = ${ws} and user_id = ${userId} for update`;

const byCode = { ok: false, code: "forbidden", error: REFUSAL };
const CHANGES: { name: string; run: (fx: Fixture) => Promise<unknown>; refused: object }[] = [
  { name: "a workspace rate", run: (fx) => add(fx, null), refused: byCode },
  { name: "a project rate", run: (fx) => add(fx, { projectId: fx.projectId }), refused: byCode },
  { name: "a person's rate", run: (fx) => add(fx, { userId: fx.ids.member }), refused: byCode },
  { name: "a correction", run: (fx) => setRate(fx.admin, null, { workspaceId: fx.ws, rateId: fx.rateId, rate: "70", from: "2026-01-01", currency: "USD" }), refused: byCode },
  { name: "a removal", run: (fx) => removeRate(fx.admin, null, fx.rateId), refused: byCode },
  { name: "a confirmed currency change", run: (fx) => toEuro(fx, true), refused: byCode },
  // Not yet confirmed, the answer would be a question with the currency and the rate counts in it.
  { name: "an unconfirmed currency change", run: (fx) => toEuro(fx, false), refused: byCode },
  { name: "a rename", run: (fx) => renameWorkspace(getDb(), fx.admin, "Renamed"), refused: { ok: false, error: REFUSAL } },
];

const LOSSES = [
  { loses: "is demoted", lose: (fx: Fixture) => changeRole(getDb(), fx.owner, fx.ids.admin, "member"), then: "member" },
  { loses: "is removed", lose: (fx: Fixture) => removeMember(getDb(), fx.owner, fx.ids.admin), then: undefined },
] as const;

describe.each(LOSSES)("a change that waited for the workspace, once the caller $loses", ({ lose, then }) => {
  it.each(CHANGES)("is refused and writes nothing: $name", async ({ run, refused }) => {
    const fx = await fixture();
    const before = await state(fx.ws);
    const answer = await whileHeld(holdWorkspace(fx.ws), () => run(fx), async () => {
      expect(await lose(fx)).toEqual({ ok: true, value: undefined });
    });
    expect(answer).toEqual(refused);
    expect(await state(fx.ws)).toEqual(before);
    expect((await rolesOf(fx.ws)).get(fx.ids.admin)).toBe(then);
  });
});

describe("the caller's role and a role change at the same moment", () => {
  it("a demotion that is not committed yet is waited for", async () => {
    const fx = await fixture();
    const before = await state(fx.ws);
    const answer = await whileHeld(
      (tx) => tx`update workspace_members set role = 'member' where workspace_id = ${fx.ws} and user_id = ${fx.ids.admin}`,
      () => add(fx, null),
    );
    expect(answer).toEqual(byCode);
    expect(await state(fx.ws)).toEqual(before);
  });

  it("a demotion waits for a change that was already allowed", async () => {
    const fx = await fixture();
    let demotion: ReturnType<typeof changeRole> | undefined;
    const answer = await whileHeld(
      (tx) => tx`select 1 from projects where id = ${fx.projectId} for update`,
      () => add(fx, { projectId: fx.projectId }),
      async (changePid) => {
        demotion = changeRole(getDb(), fx.owner, fx.ids.admin, "member");
        demotion.catch(() => {}); // awaited below
        await untilBlockedBy(sql, changePid, 1);
      },
    );
    expect(answer).toEqual({ ok: true });
    expect(await demotion).toEqual({ ok: true, value: undefined });
    expect((await state(fx.ws)).rates).toHaveLength(2);
    expect((await rolesOf(fx.ws)).get(fx.ids.admin)).toBe("member");
  });

  it("a role held in another workspace does not count", async () => {
    const fx = await fixture();
    await sql`update workspace_members set role = 'member' where workspace_id = ${fx.ws} and user_id = ${fx.ids.admin}`;
    const other = await fixture();
    await sql`insert into workspace_members (workspace_id, user_id, role) values (${other.ws}, ${fx.ids.admin}, 'admin')`;
    const before = await state(fx.ws);
    expect(await add(fx, null)).toEqual(byCode);
    expect(await state(fx.ws)).toEqual(before);
  });

  // Both directions: locking one person's row first, whichever it is, passes one of these two and fails the other.
  it("a rate for the owner locks the owner's and the admin's membership in user_id order, owner first", async () => {
    const fx = await fixture();
    const answer = await whileHeld(holdMember(fx.ws, fx.ids.admin), () => add(fx, { userId: fx.ids.owner }), async () => {
      await expect(memberRow(fx.ws, fx.ids.owner)).rejects.toMatchObject({ code: "55P03" });
    });
    expect(answer).toEqual({ ok: true });
  });

  it("a rate for the owner locks the owner's and the admin's membership in user_id order, admin first", async () => {
    const fx = await fixture({ ownerFirst: false });
    const answer = await whileHeld(holdMember(fx.ws, fx.ids.admin), () => add(fx, { userId: fx.ids.owner }), async () => {
      await expect(memberRow(fx.ws, fx.ids.owner)).resolves.toHaveLength(1);
    });
    expect(answer).toEqual({ ok: true });
  });

  it("a rename of a workspace that is being deleted is refused", async () => {
    const fx = await fixture();
    const answer = await whileHeld(
      (tx) => tx`delete from workspaces where id = ${fx.ws}`,
      () => renameWorkspace(getDb(), fx.owner, "Renamed"),
    );
    expect(answer).toEqual({ ok: false, error: REFUSAL });
  });
});
