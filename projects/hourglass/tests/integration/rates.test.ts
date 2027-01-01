// CLK-24: a rate applies from its start until the next rate starts, and only owners and admins see or change rates.
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import type { Context } from "@/server/context";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

const session = vi.hoisted(() => ({ ctx: null as Context | null, refreshed: [] as string[] }));
vi.mock("@/server/context", () => ({ getContext: async () => session.ctx }));
vi.mock("next/cache", () => ({ revalidatePath: (path: string) => void session.refreshed.push(path) }));

const { getBilling, removeRate, setRate } = await import("@/server/rates");
const actions = await import("@/app/(app)/settings/actions");

const sql = postgres(url, { max: 4, onnotice: () => {} });
afterAll(() => sql.end());

const NOW = new Date("2026-12-24T12:00:00Z");
const people = { owner: crypto.randomUUID(), admin: crypto.randomUUID(), member: crypto.randomUUID() };
let workspaceId: string;

/** `people` are its members, each in the role they are named for. */
async function newWorkspace() {
  const [{ id }] = await sql<{ id: string }[]>`insert into workspaces (name) values ('Rates Co') returning id`;
  for (const [role, userId] of Object.entries(people)) await sql`insert into workspace_members (workspace_id, user_id, role) values (${id}, ${userId}, ${role})`;
  return id;
}

function as(role: Context["role"], { timezone = "UTC", workspace = workspaceId } = {}): Context {
  return {
    user: { id: people[role], name: role, email: `${role}@example.test`, timezone, prefs: DEFAULT_PREFERENCES },
    workspace: { id: workspace, name: "Rates Co" },
    role,
    sessionId: "s",
  };
}

beforeAll(async () => {
  for (const id of Object.values(people)) await sql`insert into "user" (id, name, email) values (${id}, 'Person', ${`${id}@example.test`})`;
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  workspaceId = await newWorkspace();
  session.refreshed = [];
});
afterAll(() => vi.useRealTimers());

const add = (rate: string, from: string, ctx = as("owner")) => setRate(ctx, null, { rate, from, currency: "USD" });

/** The rates in force, oldest first: "minor units @ start". */
async function rates(ctx = as("owner")) {
  const billing = await getBilling(ctx);
  return billing!.rates.map((r) => `${r.minor} @ ${r.from.toISOString().slice(0, 16)}`).reverse();
}
const idOf = async (minor: number) => (await getBilling(as("owner")))!.rates.find((r) => r.minor === minor)!.id;
const dump = () => sql`select * from billable_rates where workspace_id = ${workspaceId} order by id`;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

const JAN = "2026-01-01T00:00";
const JUN = "2026-06-01T00:00";
const ok = { ok: true };

async function janAndJune() {
  expect(await add("50", "2026-01-01")).toEqual(ok);
  expect(await add("60", "2026-06-01")).toEqual(ok);
  expect(await rates()).toEqual([`5000 @ ${JAN}`, `6000 @ ${JUN}`]);
}

describe("schema", () => {
  it("gives a workspace inserted without a currency USD, as the previous app does", async () => {
    expect(await sql`select currency from workspaces where id = ${workspaceId}`).toEqual([{ currency: "USD" }]);
  });

  it("refuses a rate for both a project and a person, and two rates in force with one start", async () => {
    const [project] = await sql<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspaceId}, 'P', '#0ea5e9') returning id`;
    await expect(sql`insert into billable_rates (workspace_id, project_id, user_id, currency, effective_from)
      values (${workspaceId}, ${project!.id}, ${people.owner}, 'USD', now())`).rejects.toMatchObject({ code: "23514" });
    const insert = () => sql`insert into billable_rates (workspace_id, currency, rate_minor, effective_from) values (${workspaceId}, 'USD', 1, '2026-01-01Z')`;
    await insert();
    await expect(insert()).rejects.toMatchObject({ code: "23505" });
  });
});

describe("a rate applies until the next one starts", () => {
  beforeEach(janAndJune);

  it("correcting January leaves June alone, and setting it back restores the first state", async () => {
    expect(await add("55", "2026-01-01")).toEqual(ok);
    expect(await rates()).toEqual([`5500 @ ${JAN}`, `6000 @ ${JUN}`]);
    expect(await setRate(as("admin"), null, { rateId: await idOf(5500), rate: "50", from: "2026-01-01", currency: "USD" })).toEqual(ok);
    expect(await rates()).toEqual([`5000 @ ${JAN}`, `6000 @ ${JUN}`]);
  });

  it("removing June leaves January", async () => {
    expect(await removeRate(as("owner"), null, await idOf(6000))).toEqual(ok);
    expect(await rates()).toEqual([`5000 @ ${JAN}`]);
  });

  it("moving June to August keeps both values", async () => {
    expect(await setRate(as("owner"), null, { rateId: await idOf(6000), rate: "60", from: "2026-08-01", currency: "USD" })).toEqual(ok);
    expect(await rates()).toEqual([`5000 @ ${JAN}`, "6000 @ 2026-08-01T00:00"]);
  });

  it("moving a rate past its neighbour keeps the neighbour's value and start", async () => {
    await add("70", "2026-09-01");
    expect(await setRate(as("owner"), null, { rateId: await idOf(6000), rate: "60", from: "2026-10-01", currency: "USD" })).toEqual(ok);
    expect(await rates()).toEqual([`5000 @ ${JAN}`, "7000 @ 2026-09-01T00:00", "6000 @ 2026-10-01T00:00"]);
  });

  it("refuses to move a rate onto another rate's start", async () => {
    const before = await dump();
    const moved = await setRate(as("owner"), null, { rateId: await idOf(6000), rate: "60", from: "2026-01-01", currency: "USD" });
    expect(moved).toMatchObject({ ok: false, code: "invalid", field: "from" });
    expect(await dump()).toEqual(before);
  });

  it("keeps the replaced row unedited, with who replaced it and when", async () => {
    const [january] = await dump();
    await setRate(as("admin"), null, { rateId: Number(january!.id), rate: "55", from: "2026-01-01", currency: "USD" });
    const [old, , successor] = await dump();
    expect(old).toEqual({ ...january, replaced_at: successor!.created_at, replaced_by: people.admin });
    expect(successor).toMatchObject({ rate_minor: 5500, created_by: people.admin, replaced_at: null });
  });

  it("answers conflict for a rate someone already replaced", async () => {
    const stale = await idOf(5000);
    await add("55", "2026-01-01");
    const before = await dump();
    expect(await setRate(as("owner"), null, { rateId: stale, rate: "1", from: "2026-01-01", currency: "USD" })).toMatchObject({ code: "conflict" });
    expect(await removeRate(as("owner"), null, stale)).toMatchObject({ code: "conflict" });
    expect(await dump()).toEqual(before);
  });

  it("keeps the stored instant when an admin in another time zone corrects the value", async () => {
    // Midnight UTC on 1 June is still 31 May in New York, which is the date that admin sees.
    const correction = { rateId: await idOf(6000), rate: "65", from: "2026-05-31", currency: "USD" };
    expect(await setRate(as("admin", { timezone: "America/New_York" }), null, correction)).toEqual(ok);
    expect(await rates()).toEqual([`5000 @ ${JAN}`, `6500 @ ${JUN}`]);
  });

  it("corrects the rate the caller's list shows on that date, whatever zone it was set in", async () => {
    // Midnight UTC on 1 June is 09:00 on 1 June in Tokyo.
    const tokyo = as("admin", { timezone: "Asia/Tokyo" });
    expect(await add("65", "2026-06-01", tokyo)).toEqual(ok);
    expect(await rates()).toEqual([`5000 @ ${JAN}`, `6500 @ ${JUN}`]);
    const moved = await setRate(tokyo, null, { rateId: await idOf(5000), rate: "50", from: "2026-06-01", currency: "USD" });
    expect(moved).toMatchObject({ code: "invalid", field: "from" });
  });

  it("corrects either of two rates that start on one day in the caller's zone", async () => {
    await add("61", "2026-06-01", as("admin", { timezone: "America/New_York" }));
    expect(await rates()).toEqual([`5000 @ ${JAN}`, `6000 @ ${JUN}`, "6100 @ 2026-06-01T04:00"]);
    expect(await setRate(as("owner"), null, { rateId: await idOf(6000), rate: "62", from: "2026-06-01", currency: "USD" })).toEqual(ok);
    expect(await rates()).toEqual([`5000 @ ${JAN}`, `6200 @ ${JUN}`, "6100 @ 2026-06-01T04:00"]);
  });

  it("makes a second admin's change wait for the first, then corrects it", async () => {
    let second: ReturnType<typeof add> | undefined;
    await sql.begin(async (first) => {
      await first`select 1 from workspaces where id = ${workspaceId} for no key update`;
      await first`insert into billable_rates (workspace_id, currency, rate_minor, effective_from) values (${workspaceId}, 'USD', 8100, '2026-07-01Z')`;
      const [me] = await first<{ pid: number }[]>`select pg_backend_pid() as pid`;
      second = add("82", "2026-07-01", as("admin"));
      second.catch(() => {}); // asserted below
      const waiting = () => sql`select 1 from pg_stat_activity where ${me!.pid} = any(pg_blocking_pids(pid))`;
      await vi.waitFor(async () => expect(await waiting()).toHaveLength(1), { timeout: 10_000 });
    });
    expect(await second).toEqual(ok);
    expect(await rates()).toEqual([`5000 @ ${JAN}`, `6000 @ ${JUN}`, "8200 @ 2026-07-01T00:00"]);
    expect(await dump()).toHaveLength(4);
  });

  it("stores an empty rate as no rate, and 0 as a rate", async () => {
    await add("", "2026-07-01");
    await add("0", "2026-08-01");
    expect(await rates()).toEqual([`5000 @ ${JAN}`, `6000 @ ${JUN}`, "null @ 2026-07-01T00:00", "0 @ 2026-08-01T00:00"]);
  });
});

describe("where a rate can start", () => {
  it("stores midnight of the day in the time zone of the person who sets it", async () => {
    const tokyo = as("owner", { timezone: "Asia/Tokyo" });
    expect(await add("50", "2026-12-24", tokyo)).toEqual(ok);
    expect(await add("40", "beginning", tokyo)).toEqual(ok);
    expect(await rates()).toEqual(["4000 @ 2000-01-01T00:00", "5000 @ 2026-12-23T15:00"]);
  });

  it.each([
    ["tomorrow", "2026-12-25", "UTC"],
    ["the day before the floor", "1999-12-31", "UTC"],
    ["2000-01-01 east of UTC", "2000-01-01", "Asia/Tokyo"],
  ])("refuses %s with a field error", async (_, from, timezone) => {
    expect(await add("50", from, as("owner", { timezone }))).toMatchObject({ ok: false, code: "invalid", field: "from" });
    expect(await dump()).toEqual([]);
  });

  // Samoa crossed the date line at the end of 29 December 2011, so its 30 December never happened.
  it("refuses a date the caller's time zone skipped", async () => {
    const samoa = as("owner", { timezone: "Pacific/Apia" });
    expect(await add("50", "2011-12-31", samoa)).toEqual(ok);
    expect(await add("60", "2011-12-30", samoa)).toMatchObject({ code: "invalid", field: "from" });
    expect(await rates()).toHaveLength(1);
  });

  it("judges today by the caller's own calendar", async () => {
    vi.setSystemTime("2026-12-24T18:00:00Z");
    expect(await add("50", "2026-12-25")).toMatchObject({ code: "invalid" });
    expect(await add("50", "2026-12-25", as("owner", { timezone: "Asia/Tokyo" }))).toEqual(ok);
  });

  it("refuses an amount the currency can't hold", async () => {
    expect(await add("50.555", "2026-12-24")).toMatchObject({ ok: false, code: "invalid", field: "rate" });
    expect(await dump()).toEqual([]);
  });
});

describe("a rate belongs to the currency it was typed in", () => {
  beforeEach(janAndJune);
  const setCurrency = (currency: string) => sql`update workspaces set currency = ${currency} where id = ${workspaceId}`;

  it("stops applying in another currency and comes back with the first one", async () => {
    await setCurrency("EUR");
    expect(await getBilling(as("owner"))).toEqual({ currency: "EUR", rates: [], hasRates: false, kept: ["USD"] });
    await setCurrency("USD");
    expect(await rates()).toEqual([`5000 @ ${JAN}`, `6000 @ ${JUN}`]);
  });

  it("refuses a change made while the page showed another currency", async () => {
    const [usd, before] = [await idOf(5000), await dump()];
    await setCurrency("JPY");
    expect(await add("50", "2026-02-01")).toMatchObject({ code: "conflict" });
    expect(await removeRate(as("owner"), null, usd)).toMatchObject({ code: "conflict" });
    expect(await dump()).toEqual(before);
  });

  it("knows a project has a rate when the workspace has none", async () => {
    await sql`update billable_rates set replaced_at = now() where workspace_id = ${workspaceId}`;
    expect(await getBilling(as("owner"))).toMatchObject({ rates: [], hasRates: false });
    const [project] = await sql<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspaceId}, 'P', '#0ea5e9') returning id`;
    await sql`insert into billable_rates (workspace_id, project_id, currency, rate_minor, effective_from) values (${workspaceId}, ${project!.id}, 'USD', 1, '2026-01-01Z')`;
    expect(await getBilling(as("owner"))).toMatchObject({ rates: [], hasRates: true });
  });
});

describe("who can see and change rates", () => {
  beforeEach(janAndJune);
  const state = async () => [await dump(), await sql`select * from workspaces where id = ${workspaceId}`];

  it("gives a member nothing, and refuses every function", async () => {
    const [before, id] = [await state(), await idOf(5000)];
    const member = as("member");
    expect(await getBilling(member)).toBeNull();
    const refused = [
      await setRate(member, null, { rate: "1", from: "2026-01-01", currency: "USD" }),
      await setRate(member, null, { rateId: id, rate: "1", from: "2026-01-01", currency: "USD" }),
      await removeRate(member, null, id),
    ];
    for (const answer of refused) {
      expect(answer).toMatchObject({ ok: false, code: "forbidden" });
      expect(JSON.stringify(answer)).not.toMatch(/USD|50|60/);
    }
    expect(await state()).toEqual(before);
  });

  it("hides one workspace's rates from another, and refuses its rate id", async () => {
    const [before, id] = [await state(), await idOf(5000)];
    const other = as("owner", { workspace: await newWorkspace() });
    expect(await getBilling(other)).toEqual({ currency: "USD", rates: [], hasRates: false, kept: [] });
    expect(await setRate(other, null, { rateId: id, rate: "1", from: "2026-01-01", currency: "USD" })).toMatchObject({ code: "conflict" });
    expect(await removeRate(other, null, id)).toMatchObject({ code: "conflict" });
    expect(await setRate(other, null, { rate: "1", from: "2026-01-01", currency: "USD" })).toEqual(ok);
    expect(await state()).toEqual(before);
  });
});

describe("the three actions, for the workspace, a project and a person", () => {
  const RELOAD = "Reload the page and try again.";
  const gone = { ok: false, code: "not_found", error: "You can't see these rates, or they are gone. Reload the page." };
  const typed = (rate: string, more: Record<string, string> = {}) => form({ rate, starts: "date", date: "2026-07-01", currency: "USD", ...more });
  let projectId: string;
  let foreignProjectId: string;

  const newProject = async (workspace: string) =>
    (await sql<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspace}, 'P', '#0ea5e9') returning id`)[0]!.id;

  beforeEach(async () => {
    projectId = await newProject(workspaceId);
    foreignProjectId = await newProject(await newWorkspace());
    session.ctx = as("owner");
  });

  const scopes = () => [
    { scope: null, page: "/settings" },
    { scope: { projectId }, page: "/projects" },
    { scope: { userId: people.member }, page: "/team" },
  ];

  it("an admin saves, reads and removes each scope's rate, and only that scope's page is refreshed", async () => {
    session.ctx = as("admin");
    for (const { scope, page } of scopes()) {
      session.refreshed = [];
      const row = { id: expect.any(Number), value: "80.00", amount: "80.00 USD per hour", date: "2026-07-01", label: "80.00 USD per hour, from Jul 1, 2026" };
      const view = { currency: "USD", today: "2026-12-24", hasRates: true, kept: [], rates: [row] };
      const saved = await actions.setRateAction(scope, typed("80"));
      expect(saved).toEqual({ ok: true, view });
      expect(session.refreshed).toEqual([page]);
      expect(await actions.readRatesAction(scope)).toEqual(saved);
      expect(session.refreshed).toEqual([page]);
      const { id } = (await getBilling(as("admin"), scope))!.rates[0]!;
      expect(await actions.removeRateAction(scope, id)).toEqual({ ok: true, view: { ...view, hasRates: false, rates: [] } });
      expect(session.refreshed).toEqual([page, page]);
    }
  });

  it("answers a member with no amount and no currency, for every scope and their own rate, and changes nothing", async () => {
    for (const { scope } of scopes()) await setRate(as("owner"), scope, { rate: "80", from: "2026-01-01", currency: "USD" });
    const before = await dump();
    session.ctx = as("member");
    for (const { scope } of scopes()) {
      const { id } = (await getBilling(as("owner"), scope))!.rates[0]!;
      const answers = [await actions.readRatesAction(scope), await actions.setRateAction(scope, typed("1")), await actions.setRateAction(scope, typed("1", { rateId: String(id) })), await actions.removeRateAction(scope, id)];
      expect(answers[0]).toEqual(gone);
      for (const answer of answers.slice(1)) expect(answer).toMatchObject({ ok: false, code: "forbidden" });
      expect(JSON.stringify(answers)).not.toMatch(/USD|80|view/);
    }
    expect(await dump()).toEqual(before);
    expect(session.refreshed).toEqual([]);
  });

  it("refuses a scope that is missing or malformed, and never takes it for the workspace", async () => {
    await add("50", "2026-01-01");
    const [before, id] = [await dump(), await idOf(5000)];
    const wrong = [undefined, {}, "", "null", 0, false, [], { projectId, userId: people.member }, { projectId: null }, { projectId: undefined }, { userId: "a\u0000b" }, { projectId, more: 1 }];
    for (const scope of wrong) {
      const refused = { ok: false, code: "invalid", error: RELOAD };
      expect([await actions.readRatesAction(scope), await actions.setRateAction(scope, typed("1")), await actions.removeRateAction(scope, id)]).toEqual([refused, refused, refused]);
    }
    expect(await dump()).toEqual(before);
    expect(session.refreshed).toEqual([]);
  });

  it("gives one answer for another workspace's project and one that exists nowhere, and writes nothing", async () => {
    const written = () => sql`select * from billable_rates where workspace_id = ${workspaceId} or project_id = ${foreignProjectId}`;
    for (const scope of [{ projectId: foreignProjectId }, { projectId: crypto.randomUUID() }]) {
      expect(await actions.readRatesAction(scope)).toEqual(gone);
      for (const answer of [await actions.setRateAction(scope, typed("80")), await actions.removeRateAction(scope, 1)]) {
        expect(answer).toMatchObject({ ok: false, code: "not_found", error: "Project not found." });
      }
    }
    expect([...(await written())]).toEqual([]);
    expect(session.refreshed).toEqual([]);
  });

  it("refreshes nothing when the form is refused", async () => {
    expect(await actions.setRateAction({ projectId }, typed("80.555"))).toMatchObject({ ok: false, code: "invalid", field: "rate" });
    expect(await actions.setRateAction({ projectId }, typed("80", { date: "2026-02-31" }))).toMatchObject({ ok: false, code: "invalid", field: "from" });
    expect(await actions.setRateAction({ projectId }, typed("80", { currency: "EUR" }))).toMatchObject({ ok: false, code: "conflict" });
    expect(await dump()).toEqual([]);
    expect(session.refreshed).toEqual([]);
  });
});
