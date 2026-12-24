// CLK-291: which rate an entry gets and what it is worth. Rules: docs/schema-contract.md, "Money".
import { eq, sql as dsql, sum } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { projects, timeEntries, user } from "@/db/schema";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

const { entryAmountMinor, entryRateMinor } = await import("@/server/entry-amounts");
const { removeMember } = await import("@/server/members");
const { getDb } = await import("@/db/client");

const sql = postgres(url, { max: 2, onnotice: () => {} });
afterAll(() => sql.end());

type Scope = { projectId?: string; userId?: string };

let workspaceId: string;
let projectId: string;
let person: string;

const newWorkspace = async () => (await sql<{ id: string }[]>`insert into workspaces (name) values ('Amounts Co') returning id`)[0]!.id;
const newProject = async (workspace = workspaceId) =>
  (await sql<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspace}, ${crypto.randomUUID()}, '#0ea5e9') returning id`)[0]!.id;
async function newPerson() {
  const id = crypto.randomUUID();
  await sql`insert into "user" (id, name, email) values (${id}, 'Person', ${`${id}@example.test`})`;
  return id;
}

beforeEach(async () => {
  workspaceId = await newWorkspace();
  projectId = await newProject();
  person = await newPerson();
});

/** A rate from midnight UTC of `from`. No scope means the workspace's. */
const rate = (minor: number | null, from: string, scope: Scope = {}, { workspace = workspaceId, currency = "USD" } = {}) =>
  sql`insert into billable_rates (workspace_id, project_id, user_id, currency, rate_minor, effective_from)
    values (${workspace}, ${scope.projectId ?? null}, ${scope.userId ?? null}, ${currency}, ${minor}, ${`${from}T00:00:00Z`})`;
const ofProject = (): Scope => ({ projectId });
const ofPerson = (): Scope => ({ userId: person });

/** An entry of `person`; `seconds: null` is a running timer. */
async function entry(start: string, { seconds = 3600 as number | null, billable = true, project = projectId as string | null } = {}) {
  const started = new Date(start);
  const ended = seconds === null ? null : new Date(started.getTime() + seconds * 1000);
  const [row] = await sql<{ id: string }[]>`
    insert into time_entries (workspace_id, user_id, project_id, started_at, ended_at, duration_seconds, billable)
    values (${workspaceId}, ${person}, ${project}, ${started}, ${ended}, ${seconds}, ${billable}) returning id`;
  return row!.id;
}

/** The two expressions, selected bare from `time_entries` with no join. */
async function priced(id: string) {
  const [row] = await getDb()
    .select({ rate: entryRateMinor("USD"), amount: entryAmountMinor("USD") })
    .from(timeEntries)
    .where(eq(timeEntries.id, id));
  return row!;
}
const rateAt = async (start: string, options?: Parameters<typeof entry>[1]) => (await priced(await entry(start, options))).rate;

describe("which rate an entry gets", () => {
  it("the project's rate wins over the member's, and the member's over the workspace's", async () => {
    const id = await entry("2026-07-01T09:00:00Z");
    await rate(5000, "2026-01-01");
    expect((await priced(id)).rate).toBe(5000);
    await rate(6000, "2026-01-01", ofPerson());
    expect((await priced(id)).rate).toBe(6000);
    await rate(8000, "2026-01-01", ofProject());
    expect(await priced(id)).toEqual({ rate: 8000, amount: "8000" });
  });

  it("an entry without a project uses the member's rate, then the workspace's", async () => {
    const id = await entry("2026-07-01T09:00:00Z", { project: null });
    await rate(8000, "2026-01-01", ofProject());
    await rate(5000, "2026-01-01");
    expect((await priced(id)).rate).toBe(5000);
    await rate(6000, "2026-01-01", ofPerson());
    expect((await priced(id)).rate).toBe(6000);
  });

  it("an empty project rate falls through to the member's rate, and does not revive the project's older rate", async () => {
    await rate(6000, "2026-01-01", ofPerson());
    await rate(9000, "2026-01-01", ofProject());
    await rate(null, "2026-06-01", ofProject());
    expect(await rateAt("2026-05-01T09:00:00Z")).toBe(9000);
    expect(await rateAt("2026-07-01T09:00:00Z")).toBe(6000);
  });

  it("a rate of 0 is a rate and stops the lookup", async () => {
    await rate(6000, "2026-01-01", ofPerson());
    await rate(0, "2026-01-01", ofProject());
    expect(await priced(await entry("2026-07-01T09:00:00Z"))).toEqual({ rate: 0, amount: "0" });
  });

  it("no rate in any scope gives a null amount, and time that is not billable gives 0", async () => {
    expect(await priced(await entry("2026-07-01T09:00:00Z"))).toEqual({ rate: null, amount: null });
    expect(await priced(await entry("2026-07-02T09:00:00Z", { billable: false }))).toEqual({ rate: null, amount: "0" });
  });

  it("an entry uses the rate in force at its start, and one that starts exactly on the change uses the new rate", async () => {
    await rate(5000, "2026-01-01", ofProject());
    await rate(6000, "2026-06-01", ofProject());
    // Crosses the change: billed whole at the rate of its start.
    expect(await priced(await entry("2026-05-31T23:00:00Z", { seconds: 7200 }))).toEqual({ rate: 5000, amount: "10000" });
    expect(await rateAt("2026-06-01T00:00:00Z")).toBe(6000);
  });

  it("a project rate from today leaves last month's amounts identical", async () => {
    await rate(5000, "2026-01-01");
    const ids = [await entry("2026-11-03T09:00:00Z"), await entry("2026-11-30T23:30:00Z")];
    const amounts = () => Promise.all(ids.map(async (id) => (await priced(id)).amount));
    const before = await amounts();
    await rate(9000, "2026-12-24", ofProject());
    expect(await amounts()).toEqual(before);
    expect(await rateAt("2026-12-24T09:00:00Z")).toBe(9000);
  });

  it("a backdated project rate changes amounts from that date on, and none before it", async () => {
    await rate(5000, "2026-01-01");
    const [before, after] = [await entry("2026-05-31T09:00:00Z"), await entry("2026-06-02T09:00:00Z")];
    await rate(9000, "2026-06-01", ofProject());
    expect((await priced(before)).amount).toBe("5000");
    expect((await priced(after)).amount).toBe("9000");
  });

  it("removing a member leaves the amounts of their past time identical", async () => {
    const owner = await newPerson();
    await sql`insert into workspace_members (workspace_id, user_id, role) values (${workspaceId}, ${owner}, 'owner'), (${workspaceId}, ${person}, 'member')`;
    await rate(9500, "2026-01-01", ofPerson());
    const id = await entry("2026-07-01T09:00:00Z", { project: null });
    const before = await priced(id);
    expect(await removeMember(getDb(), { user: { id: owner }, workspace: { id: workspaceId }, role: "owner" }, person)).toMatchObject({ ok: true });
    expect(await priced(id)).toEqual(before);
    expect(before.amount).toBe("9500");
  });

  it("ignores replaced rates and rates in another currency", async () => {
    await rate(5000, "2026-01-01");
    await rate(9000, "2026-06-01", ofProject());
    await sql`update billable_rates set replaced_at = now() where workspace_id = ${workspaceId} and rate_minor = 9000`;
    await rate(7000, "2026-06-01", ofProject(), { currency: "EUR" });
    await rate(7500, "2026-06-01", ofPerson(), { currency: "EUR" });
    expect(await rateAt("2026-07-01T09:00:00Z")).toBe(5000);
  });

  // The person is in both workspaces, and every rate of the other one starts later than the entry's own.
  it("never uses another workspace's rate, though it starts later in every scope", async () => {
    await rate(5000, "2026-01-01");
    const other = await newWorkspace();
    const theirs = await newProject(other);
    await rate(9100, "2026-06-01", { projectId: theirs }, { workspace: other });
    await rate(9200, "2026-06-01", ofPerson(), { workspace: other });
    await rate(9300, "2026-06-01", {}, { workspace: other });
    // A stray row the database accepts: their workspace, this project.
    await rate(9400, "2026-06-01", ofProject(), { workspace: other });
    expect(await rateAt("2026-12-01T09:00:00Z")).toBe(5000);
    expect(await rateAt("2026-12-02T09:00:00Z", { project: null })).toBe(5000);
  });

  it("gives the same rates in a query with joins", async () => {
    await rate(5000, "2026-01-01");
    await rate(6000, "2026-03-01", ofPerson());
    await rate(8000, "2026-06-01", ofProject());
    await entry("2026-02-01T09:00:00Z");
    await entry("2026-04-01T09:00:00Z");
    await entry("2026-07-01T09:00:00Z");
    const columns = { rate: entryRateMinor("USD"), amount: entryAmountMinor("USD") };
    const joined = await getDb()
      .select(columns)
      .from(timeEntries)
      .leftJoin(projects, eq(projects.id, timeEntries.projectId))
      .leftJoin(user, eq(user.id, timeEntries.userId))
      .where(eq(timeEntries.workspaceId, workspaceId))
      .orderBy(timeEntries.startedAt);
    expect(joined).toEqual([{ rate: 5000, amount: "5000" }, { rate: 6000, amount: "6000" }, { rate: 8000, amount: "8000" }]);
  });

  it("an entry moved to another project takes that project's rate at the entry's start", async () => {
    const second = await newProject();
    await rate(8000, "2026-01-01", ofProject());
    await rate(7000, "2026-01-01", { projectId: second });
    await rate(9000, "2026-08-01", { projectId: second });
    const id = await entry("2026-07-01T09:00:00Z");
    expect((await priced(id)).amount).toBe("8000");
    await sql`update time_entries set project_id = ${second} where id = ${id}`;
    expect((await priced(id)).amount).toBe("7000");
  });
});

describe("what an entry is worth", () => {
  it("switching billable off gives 0, and on again gives the amount it had", async () => {
    await rate(5000, "2026-01-01");
    const id = await entry("2026-07-01T09:00:00Z", { seconds: 5400 });
    const toggle = (on: boolean) => sql`update time_entries set billable = ${on} where id = ${id}`;
    expect((await priced(id)).amount).toBe("7500");
    await toggle(false);
    expect((await priced(id)).amount).toBe("0");
    await toggle(true);
    expect((await priced(id)).amount).toBe("7500");
  });

  it("a running entry has a rate but no amount", async () => {
    await rate(5000, "2026-01-01");
    expect(await priced(await entry("2026-07-01T09:00:00Z", { seconds: null }))).toEqual({ rate: 5000, amount: null });
  });

  it("rounds half up once per entry: 20 minutes at 100.00 is 33.33, and three of them are 99.99", async () => {
    await rate(10_000, "2026-01-01");
    for (const day of ["01", "02", "03"]) expect((await priced(await entry(`2026-07-${day}T09:00:00Z`, { seconds: 1200 }))).amount).toBe("3333");
    const [total] = await getDb().select({ amount: sum(entryAmountMinor("USD")) }).from(timeEntries).where(eq(timeEntries.workspaceId, workspaceId));
    expect(total!.amount).toBe("9999");
    // One second at 18.00 an hour is exactly half a minor unit, and at 17.99 just under it.
    await rate(1800, "2026-08-01");
    await rate(1799, "2026-09-01");
    expect((await priced(await entry("2026-08-01T09:00:00Z", { seconds: 1 }))).amount).toBe("1");
    expect((await priced(await entry("2026-09-01T09:00:00Z", { seconds: 1 }))).amount).toBe("0");
  });

  it("prices the longest entry at the highest rate without overflowing", async () => {
    await rate(1_000_000_000, "2026-01-01");
    expect((await priced(await entry("2026-01-01T00:00:00Z", { seconds: 999 * 3600 }))).amount).toBe("999000000000");
  });

  it("sums inside a grouped query", async () => {
    const second = await newProject();
    await rate(5000, "2026-01-01");
    await rate(8000, "2026-01-01", ofProject());
    await entry("2026-07-01T09:00:00Z");
    await entry("2026-07-02T09:00:00Z");
    await entry("2026-07-03T09:00:00Z", { project: second });
    const rows = await getDb()
      .select({ projectId: timeEntries.projectId, amount: sum(entryAmountMinor("USD")) })
      .from(timeEntries)
      .where(eq(timeEntries.workspaceId, workspaceId))
      .groupBy(timeEntries.projectId)
      .orderBy(dsql`2`);
    expect(rows).toEqual([{ projectId: second, amount: "5000" }, { projectId, amount: "16000" }]);
  });
});
