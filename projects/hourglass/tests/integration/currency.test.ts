// CLK-328: owners and admins choose the workspace currency. Nothing is converted, and the question says what changes.
import { and, eq } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { timeEntries } from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import type { Context } from "@/server/context";
import { whileHeld } from "./helpers/barrier";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

const session = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({ getContext: async () => session.ctx }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { getBilling, readCurrency, setCurrency, setRate } = await import("@/server/rates");
const { entryAmountMinor } = await import("@/server/entry-amounts");
const { getDb } = await import("@/db/client");
const actions = await import("@/app/(app)/settings/actions");

const sql = postgres(url, { max: 4, onnotice: () => {} });
afterAll(() => sql.end());

const people = { owner: crypto.randomUUID(), admin: crypto.randomUUID(), member: crypto.randomUUID() };
let workspaceId: string;
let projectId: string;

/** `people` are its members, each in the role they are named for. */
async function newWorkspace() {
  const [{ id }] = await sql<{ id: string }[]>`insert into workspaces (name) values ('Currency Co') returning id`;
  for (const [role, userId] of Object.entries(people)) await sql`insert into workspace_members (workspace_id, user_id, role) values (${id}, ${userId}, ${role})`;
  return id;
}
const newProject = async () =>
  (await sql<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspaceId}, ${crypto.randomUUID()}, '#0ea5e9') returning id`)[0]!.id;

function as(role: Context["role"], { workspace = workspaceId } = {}): Context {
  return {
    user: { id: people[role], name: role, email: `${role}@example.test`, timezone: "UTC", prefs: DEFAULT_PREFERENCES },
    workspace: { id: workspace, name: "Currency Co" },
    role,
    sessionId: "s",
  };
}

beforeAll(async () => {
  for (const id of Object.values(people)) await sql`insert into "user" (id, name, email) values (${id}, 'Person', ${`${id}@example.test`})`;
});

beforeEach(async () => {
  workspaceId = await newWorkspace();
  projectId = await newProject();
});

type Scope = { projectId?: string; userId?: string };
const rate = (currency: string, minor: number | null, scope: Scope = {}, from = "2026-01-01") =>
  sql`insert into billable_rates (workspace_id, project_id, user_id, currency, rate_minor, effective_from)
    values (${workspaceId}, ${scope.projectId ?? null}, ${scope.userId ?? null}, ${currency}, ${minor}, ${`${from}T00:00:00Z`})`;

/** A change from the currency the workspace is in now. */
async function changeTo(to: string, { confirmed = true, ctx = as("owner") } = {}) {
  const [{ currency: from }] = await sql<{ currency: string }[]>`select currency from workspaces where id = ${ctx.workspace.id}`;
  return setCurrency(ctx, { workspaceId: ctx.workspace.id, from, to, confirmed });
}
const ask = (to: string) => changeTo(to, { confirmed: false });

const stored = async () => (await sql<{ currency: string }[]>`select currency from workspaces where id = ${workspaceId}`)[0]!.currency;
const history = () => sql`select from_currency, to_currency, changed_by from workspace_currency_changes where workspace_id = ${workspaceId} order by id`;
const rates = () => sql`select * from billable_rates where workspace_id = ${workspaceId} order by id`;
const state = async () => [await stored(), await rates(), await history()];

const AMOUNTS_CHANGE = "Amounts on time already tracked change too, so they may differ from reports you have sent. Nothing is converted.";
const question = (error: string) => ({ ok: false, code: "confirm", error });

describe("the question before a change", () => {
  it("asks before a change that stops rates, and writes nothing", async () => {
    await rate("USD", 5000);
    await rate("USD", 6000, {}, "2026-06-01");
    await rate("USD", 8000, { projectId });
    await rate("EUR", 4000, { userId: people.member });
    const before = await state();
    expect(await ask("EUR")).toEqual(
      question(`3 rates in USD stop applying: 2 for the workspace, 1 for a project. 1 rate in EUR applies again. Time without a EUR rate has no amount. ${AMOUNTS_CHANGE} Changing back to USD brings its rates back.`),
    );
    expect(await state()).toEqual(before);
  });

  it("counts workspace, project and member rates, and leaves out replaced and empty ones", async () => {
    const second = await newProject();
    for (const scope of [{}, { projectId }, { projectId: second }, { userId: people.member }, { userId: people.admin }]) await rate("USD", 5000, scope);
    await rate("USD", null, {}, "2026-02-01");
    await rate("USD", 1, {}, "2026-03-01");
    await sql`update billable_rates set replaced_at = now() where workspace_id = ${workspaceId} and rate_minor = 1`;
    await rate("EUR", 4000);
    await rate("EUR", 4500, {}, "2026-06-01");
    expect(await ask("EUR")).toEqual(
      question(
        `5 rates in USD stop applying: 1 for the workspace, 2 for projects, 2 for people. 2 rates in EUR apply again. Time without a EUR rate has no amount. Projects and people without a EUR rate use the workspace's EUR rate. ${AMOUNTS_CHANGE} Changing back to USD brings its rates back.`,
      ),
    );
  });

  it("with only an empty EUR rate, says that time has no amount until a EUR rate is set", async () => {
    await rate("USD", 8000, { userId: people.member });
    await rate("EUR", null);
    expect(await ask("EUR")).toEqual(
      question(`1 rate in USD stops applying: 1 for a person. Time has no amount until you set a rate in EUR. ${AMOUNTS_CHANGE} Changing back to USD brings its rates back.`),
    );
  });

  it("with only a project EUR rate, says that time without a EUR rate has no amount", async () => {
    await rate("USD", 5000);
    await rate("EUR", 8000, { projectId });
    expect(await ask("EUR")).toEqual(
      question(`1 rate in USD stops applying: 1 for the workspace. 1 rate in EUR applies again. Time without a EUR rate has no amount. ${AMOUNTS_CHANGE} Changing back to USD brings its rates back.`),
    );
  });

  it("asks when only the new currency has rates", async () => {
    await rate("EUR", 4000);
    expect(await ask("EUR")).toEqual(question(`1 rate in EUR applies again. Time without a EUR rate has no amount. ${AMOUNTS_CHANGE}`));
    expect(await stored()).toBe("USD");
  });

  it("changes at once when neither currency has a numbered rate", async () => {
    await rate("USD", null);
    await rate("EUR", null);
    await rate("GBP", 5000);
    expect(await ask("EUR")).toEqual({ ok: true });
    expect(await stored()).toBe("EUR");
  });
});

/** A billable hour on 1 July, priced the way a report prices it: with the currency read for the caller. */
async function hourOnAProject() {
  const [entry] = await sql<{ id: string }[]>`
    insert into time_entries (workspace_id, user_id, project_id, billable, started_at, ended_at, duration_seconds)
    values (${workspaceId}, ${people.member}, ${projectId}, true, '2026-07-01T09:00Z', '2026-07-01T10:00Z', 3600) returning id`;
  return async () => {
    const currency = await readCurrency(getDb(), as("owner"));
    const [row] = await getDb()
      .select({ amount: entryAmountMinor(currency!) })
      .from(timeEntries)
      .where(and(eq(timeEntries.id, entry!.id), eq(timeEntries.workspaceId, workspaceId)));
    return row!.amount;
  };
}

describe("a change converts and edits nothing", () => {
  it("converts nothing and edits no rate row", async () => {
    await rate("USD", 5000);
    await rate("USD", 8000, { projectId });
    const before = await rates();
    expect(await changeTo("JPY")).toEqual({ ok: true });
    expect(await stored()).toBe("JPY");
    expect(await rates()).toEqual(before);
  });

  it("changing back gives the same amount for the same entry", async () => {
    await rate("USD", 5000);
    const amount = await hourOnAProject();
    expect(await amount()).toBe("5000");
    expect(await changeTo("EUR")).toEqual({ ok: true });
    expect(await amount()).toBeNull();
    expect(await changeTo("USD")).toEqual({ ok: true });
    expect(await amount()).toBe("5000");
  });

  it("a project with only a USD rate uses the workspace's EUR rate after the change", async () => {
    await rate("USD", 8000, { projectId });
    await rate("EUR", 4000);
    const amount = await hourOnAProject();
    expect(await amount()).toBe("8000");
    expect(await changeTo("EUR")).toEqual({ ok: true });
    expect(await amount()).toBe("4000");
  });

  it("getBilling names the currencies whose rates are kept, and none when there are none", async () => {
    expect((await getBilling(as("owner")))!.kept).toEqual([]);
    await rate("USD", 5000);
    await rate("JPY", 5000, { projectId });
    await rate("GBP", 5000, { userId: people.member });
    await rate("CHF", null);
    expect((await getBilling(as("owner")))!.kept).toEqual(["GBP", "JPY"]);
    expect(await changeTo("JPY")).toEqual({ ok: true });
    expect(await getBilling(as("owner"))).toMatchObject({ currency: "JPY", kept: ["GBP", "USD"] });
  });

  it("after a change to JPY refuses 50.5, and to KWD saves 5.125 as 5125", async () => {
    const add = (text: string, currency: string) => setRate(as("owner"), null, { workspaceId, rate: text, currency, from: "beginning" });
    expect(await changeTo("JPY")).toEqual({ ok: true });
    expect(await add("50.5", "JPY")).toMatchObject({ code: "invalid", field: "rate", error: "JPY amounts have no decimals." });
    expect(await add("abc", "JPY")).toMatchObject({ error: "Enter a number like 50." });
    expect(await rates()).toEqual([]);
    expect(await changeTo("KWD")).toEqual({ ok: true });
    expect(await add("5.125", "KWD")).toEqual({ ok: true });
    expect((await rates()).map((r) => [r.currency, r.rate_minor])).toEqual([["KWD", 5125]]);
  });

  it("a rate typed for the old currency is refused after the change", async () => {
    expect(await changeTo("EUR")).toEqual({ ok: true });
    expect(await setRate(as("owner"), null, { workspaceId, rate: "50", currency: "USD", from: "beginning" })).toMatchObject({ code: "conflict" });
    expect(await rates()).toEqual([]);
  });
});

const input = (patch: object = {}) => ({ workspaceId, from: "USD", to: "EUR", confirmed: true, ...patch });

describe("who changed it, and when", () => {
  it("records from, to, who and when, once per change, and nothing for a refused or repeated one", async () => {
    await rate("USD", 5000);
    const now = async () => (await sql<{ now: Date }[]>`select now()`)[0]!.now.getTime();
    const before = await now();
    expect(await setCurrency(as("owner"), input({ confirmed: false }))).toMatchObject({ code: "confirm" });
    expect(await setCurrency(as("owner"), input({ to: "XXX" }))).toMatchObject({ code: "invalid" });
    expect(await setCurrency(as("owner"), input({ to: "USD" }))).toEqual({ ok: true });
    expect([...(await history())]).toEqual([]);
    expect(await setCurrency(as("owner"), input())).toEqual({ ok: true });
    expect(await setCurrency(as("owner"), input())).toMatchObject({ code: "conflict" });
    expect(await changeTo("USD", { ctx: as("admin") })).toEqual({ ok: true });
    expect([...(await history())]).toEqual([
      { from_currency: "USD", to_currency: "EUR", changed_by: people.owner },
      { from_currency: "EUR", to_currency: "USD", changed_by: people.admin },
    ]);
    const times = await sql<{ at: Date }[]>`select changed_at as at from workspace_currency_changes where workspace_id = ${workspaceId}`;
    const after = await now();
    for (const { at } of times) expect(at.getTime() >= before && at.getTime() <= after).toBe(true);
  });

  it("two admins at once: one change, one conflict, one history row", async () => {
    let both: Promise<unknown[]> | undefined;
    await sql.begin(async (holder) => {
      await holder`select 1 from workspaces where id = ${workspaceId} for no key update`;
      const [me] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid`;
      both = Promise.all([setCurrency(as("owner"), input()), setCurrency(as("admin"), input({ to: "JPY" }))]);
      both.catch(() => {}); // asserted below
      const waiting = () => sql`with recursive blocked(pid) as (
          select ${me!.pid}::int union select a.pid from pg_stat_activity a, blocked b where b.pid = any(pg_blocking_pids(a.pid))
        ) select pid from blocked where pid <> ${me!.pid}`;
      await vi.waitFor(async () => expect(await waiting()).toHaveLength(2), { timeout: 10_000 });
    });
    const answers = (await both!) as { ok: boolean; code?: string }[];
    expect(answers.map((a) => (a.ok ? "ok" : a.code)).sort()).toEqual(["conflict", "ok"]);
    const rows = await history();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.to_currency).toBe(await stored());
  });
});

// CLK-471: `changeSettings` hands no currency on; src/server/rates.ts reads it in the same transaction, after the lock.
describe("the currency is read under the workspace's lock", () => {
  const move = (tx: postgres.TransactionSql) => tx`update workspaces set currency = 'EUR' where id = ${workspaceId}`;

  it("a rate that waited for a currency change is refused, not saved in the old currency", async () => {
    const answer = await whileHeld(sql, move, () => setRate(as("owner"), null, { workspaceId, rate: "60", from: "2026-01-01", currency: "USD" }));
    expect(answer).toEqual({ ok: false, code: "conflict", error: "The currency changed. Reload and check the rate.", field: undefined });
    expect(await rates()).toEqual([]);
  });

  it("a currency change that waited for another one is judged against the new currency", async () => {
    const answer = await whileHeld(sql, move, () => setCurrency(as("admin"), { workspaceId, from: "USD", to: "JPY", confirmed: true }));
    expect(answer).toEqual({ ok: false, code: "conflict", error: "The currency was already changed to EUR. Reload the page.", field: undefined });
    expect([await stored(), await history()]).toEqual(["EUR", []]);
  });
});

describe("who may change it, and what is accepted", () => {
  it("refuses a member and changes nothing", async () => {
    await rate("USD", 5000);
    await rate("EUR", 6000);
    const before = await state();
    session.ctx = as("member");
    const refused = [
      await setCurrency(as("member"), input()),
      await setCurrency(as("member"), input({ confirmed: false })),
      await actions.setCurrencyAction(input()),
      await actions.setCurrencyAction(input({ confirmed: false })),
    ];
    for (const answer of refused) {
      expect(answer).toMatchObject({ ok: false, code: "forbidden" });
      expect(JSON.stringify(answer)).not.toMatch(/USD|EUR|rate|\d/);
    }
    expect(await getBilling(as("member"))).toBeNull();
    expect(await state()).toEqual(before);
  });

  it("lets an admin change it through the action", async () => {
    session.ctx = as("admin");
    expect(await actions.setCurrencyAction(input())).toEqual({ ok: true });
    expect(await stored()).toBe("EUR");
  });

  it("refuses a page that shows another workspace, or an old currency", async () => {
    const before = await state();
    const other = await newWorkspace();
    session.ctx = as("owner", { workspace: other });
    expect(await actions.setCurrencyAction(input())).toEqual({
      ok: false,
      code: "conflict",
      error: "You're now in Currency Co, so the currency wasn't changed. Reload the page to see that workspace's settings.",
    });
    const [untouched] = await sql`select currency from workspaces where id = ${other}`;
    expect(untouched).toEqual({ currency: "USD" });
    session.ctx = as("owner");
    expect(await actions.setCurrencyAction(input({ from: "GBP" }))).toEqual({ ok: false, code: "conflict", error: "The currency was already changed to USD. Reload the page." });
    expect(await state()).toEqual(before);
  });

  it.each([
    ["a code that is not in the list", "XXX"],
    ["a withdrawn code", "HRK"],
    ["lower case", "eur"],
    ["a symbol", "US$"],
    ["too long", "EURO"],
    ["a control character", "E\u0000R"],
    ["not text", { code: "EUR" }],
  ])("refuses %s", async (_, to) => {
    const before = await state();
    session.ctx = as("owner");
    expect(await actions.setCurrencyAction(input({ to }))).toEqual({ ok: false, code: "invalid", error: "Pick a currency from the list." });
    expect(await state()).toEqual(before);
  });

  it("a workspace in a withdrawn currency can leave it", async () => {
    await sql`update workspaces set currency = 'HRK' where id = ${workspaceId}`;
    expect(await changeTo("EUR")).toEqual({ ok: true });
    expect(await stored()).toBe("EUR");
  });
});
