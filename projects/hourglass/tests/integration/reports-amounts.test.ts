// CLK-25: what the billable time of a report is worth. Two promises: a member's answer holds no money at all, and the
// amounts add up to the minor unit, from the entries to the total. Rules: docs/schema-contract.md, "Money".
import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import { NO_FILTERS, type ReportFilterState } from "@/lib/reports/filters";
import type { Group, SubGroup } from "@/lib/reports/summary-url";
import type { Context } from "@/server/context";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

const session = vi.hoisted(() => ({ ctx: null as Context | null, afterCurrency: null as (() => Promise<void>) | null }));
vi.mock("@/server/context", () => ({ getContext: async () => session.ctx }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
// The real one, then whatever somebody else commits right after it.
vi.mock("@/server/rates", async (original) => {
  const real = await original<typeof import("@/server/rates")>();
  const readCurrency: typeof real.readCurrency = async (db, ctx) => {
    const currency = await real.readCurrency(db, ctx);
    await session.afterCurrency?.();
    return currency;
  };
  return { ...real, readCurrency };
});

const { getDetailedReport, getSummaryReport } = await import("@/server/reports");
const { getMyWeek } = await import("@/server/dashboard");
const { getBilling, removeRate, setCurrency, setRate } = await import("@/server/rates");
const { removeMember } = await import("@/server/members");
const { getDb } = await import("@/db/client");
const { GET } = await import("@/app/(app)/reports/export/route");
const { setRateAction } = await import("@/app/(app)/settings/actions");

const sql = postgres(url, { max: 4, onnotice: () => {} });
afterAll(() => sql.end());

const NOW = new Date("2026-12-24T12:00:00Z");
const YEAR = { from: "2026-01-01", to: "2026-12-31" };
type Role = Context["role"];
const people: Record<Role, string> = { owner: crypto.randomUUID(), admin: crypto.randomUUID(), member: crypto.randomUUID() };
let workspaceId: string;

beforeAll(async () => {
  for (const [role, id] of Object.entries(people)) await sql`insert into "user" (id, name, email) values (${id}, ${role}, ${`${id}@example.test`})`;
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  session.afterCurrency = null;
  workspaceId = (await sql<{ id: string }[]>`insert into workspaces (name) values ('Worth Co') returning id`)[0]!.id;
  for (const [role, id] of Object.entries(people)) await sql`insert into workspace_members (workspace_id, user_id, role) values (${workspaceId}, ${id}, ${role})`;
  as("owner");
});
afterAll(() => vi.useRealTimers());

function as(role: Role): Context {
  session.ctx = { user: { id: people[role], name: role, email: `${role}@example.test`, timezone: "UTC", prefs: DEFAULT_PREFERENCES }, workspace: { id: workspaceId, name: "Worth Co" }, role, sessionId: "s" };
  return session.ctx;
}

const newProject = async (name: string = crypto.randomUUID()) =>
  (await sql<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspaceId}, ${name}, '#0ea5e9') returning id`)[0]!.id;

type Scope = { projectId?: string; userId?: string };
/** A rate in force from midnight UTC of `from`, in minor units. No scope means the workspace's. */
const rate = (minor: number | null, { from = "2026-01-01", currency = "USD", ...scope }: Scope & { from?: string; currency?: string } = {}) =>
  sql`insert into billable_rates (workspace_id, project_id, user_id, currency, rate_minor, effective_from)
    values (${workspaceId}, ${scope.projectId ?? null}, ${scope.userId ?? null}, ${currency}, ${minor}, ${`${from}T00:00:00Z`})`;

type Entry = { at: string; seconds?: number; billable?: boolean; projectId?: string | null; userId?: string; description?: string };
async function entry({ at, seconds = 3600, billable = true, projectId = null, userId = people.member, description = "" }: Entry) {
  const started = new Date(at);
  const [row] = await sql<{ id: string }[]>`
    insert into time_entries (workspace_id, user_id, project_id, started_at, ended_at, duration_seconds, billable, description)
    values (${workspaceId}, ${userId}, ${projectId}, ${started}, ${new Date(started.getTime() + seconds * 1000)}, ${seconds}, ${billable}, ${description}) returning id`;
  return row!.id;
}

type Asked = { from: string; to: string; filters?: ReportFilterState };
async function summary(group: Group, sub: SubGroup | null = null, range: Asked = YEAR, options?: Parameters<typeof getSummaryReport>[1]) {
  const result = await getSummaryReport({ ...range, group, sub }, options);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}
async function detailed(page = 1, range: Asked = YEAR) {
  const result = await getDetailedReport({ ...range, page });
  if (!result.ok) throw new Error(result.error);
  return result.value;
}
/** The one total of the range, which both reports must give. */
async function total(range: Asked = YEAR) {
  const { amounts } = await summary("project", null, range);
  expect((await detailed(1, range)).amounts).toEqual(amounts);
  return amounts!.total.minor;
}

describe("which rate the reports use", () => {
  const month = (m: string) => ({ from: `2026-${m}-01`, to: `2026-${m}-28` });
  const byMonth = async () => [await total(month("03")), await total(month("06")), await total(month("07")), await total(month("08"))];
  const change = (input: { rate: string; from: string; rateId?: number }) => setRate(as("owner"), null, { currency: "USD", ...input });
  const juneRate = async () => (await getBilling(as("owner")))!.rates.find((r) => r.minor === 6000)!.id;

  beforeEach(async () => {
    for (const m of ["03", "06", "07", "08"]) await entry({ at: `2026-${m}-10T09:00:00Z` });
    await change({ rate: "50", from: "2026-01-01" });
    await change({ rate: "60", from: "2026-06-01" });
    expect(await byMonth()).toEqual([5000, 6000, 6000, 6000]);
  });

  it("correcting January to 55 leaves June at 60", async () => {
    await change({ rate: "55", from: "2026-01-01" });
    expect(await byMonth()).toEqual([5500, 6000, 6000, 6000]);
  });

  it("removing June bills it at the January rate", async () => {
    await removeRate(as("owner"), null, await juneRate());
    expect(await byMonth()).toEqual([5000, 5000, 5000, 5000]);
  });

  it("moving June to August bills June and July at the January rate", async () => {
    await change({ rate: "60", from: "2026-08-01", rateId: await juneRate() });
    expect(await byMonth()).toEqual([5000, 5000, 5000, 6000]);
  });

  it("an entry that starts at the instant a rate starts gets that rate", async () => {
    await entry({ at: "2026-05-31T23:59:59Z", description: "before" });
    await entry({ at: "2026-06-01T00:00:00Z", description: "at the start" });
    const { entries } = await detailed(1, { from: "2026-05-31", to: "2026-06-01" });
    expect(entries.map((e) => [e.description, e.worth])).toEqual([
      ["at the start", { rateMinor: 6000, amountMinor: 6000 }],
      ["before", { rateMinor: 5000, amountMinor: 5000 }],
    ]);
  });

  it("a rate saved on a project's screen prices that project's time and no other", async () => {
    await rate(5000);
    const [projectId, other] = [await newProject("Priced"), await newProject("Other")];
    await entry({ at: "2026-08-03T09:00:00Z", projectId });
    await entry({ at: "2026-08-04T09:00:00Z", projectId: other });
    const form = new FormData();
    for (const [name, value] of Object.entries({ rate: "80", starts: "beginning", currency: "USD" })) form.set(name, value);
    expect(await setRateAction({ projectId }, form)).toMatchObject({ ok: true });
    const { groups } = await summary("project");
    expect(groups.map((g) => g.amount!.minor).sort()).toEqual([5000, 8000]);
    expect(groups.find((g) => g.amount!.minor === 8000)).toMatchObject({ label: "Priced" });
  });

  it("a new workspace or project rate from today, and a removed member, leave last month's reports identical", async () => {
    const projectId = await newProject();
    await rate(7500, { userId: people.member });
    await entry({ at: "2026-11-10T09:00:00Z", projectId });
    await entry({ at: "2026-11-11T09:00:00Z", userId: people.owner });
    const november = { from: "2026-11-01", to: "2026-11-30" };
    const both = async () => [await summary("user", "project", november), await detailed(1, november)];
    const before = await both();
    expect(await total(november)).toBe(13_500);

    await change({ rate: "90", from: "2026-12-24" });
    await setRate(as("owner"), { projectId }, { currency: "USD", rate: "95", from: "2026-12-24" });
    expect(await removeMember(getDb(), as("owner"), people.member)).toMatchObject({ ok: true });
    expect(await both()).toEqual(before);
  });
});

describe("amounts add up", () => {
  const sumOf = (rows: { amount?: { minor: number; unpricedSeconds: number } }[]) =>
    rows.reduce((sum, { amount }) => ({ minor: sum.minor + amount!.minor, unpricedSeconds: sum.unpricedSeconds + amount!.unpricedSeconds }), { minor: 0, unpricedSeconds: 0 });

  it("20 minutes at 100.00 is 33.33, and three of them are 99.99", async () => {
    await rate(10_000);
    for (const day of ["01", "02", "03"]) await entry({ at: `2026-07-${day}T09:00:00Z`, seconds: 1200 });
    expect((await detailed()).entries.map((e) => e.worth)).toEqual(Array(3).fill({ rateMinor: 10_000, amountMinor: 3333 }));
    expect((await summary("project", "description")).groups[0]).toMatchObject({ amount: { minor: 9999 }, children: [{ amount: { minor: 9999 } }] });
    expect(await total()).toBe(9999);
  });

  describe("over 130 entries of two people in three projects, one of them without a rate", () => {
    let expected: { minor: number; unpricedSeconds: number };

    /** Website has 60 descriptions, so its smallest ten go into "Other". Every seventh entry is not billable. */
    beforeEach(async () => {
      const [web, brand, unpriced] = [await newProject("Website"), await newProject("Brand"), await newProject("No rate")];
      await rate(8333, { projectId: web });
      await rate(6111, { projectId: brand, from: "2026-02-01" });
      await rate(9999, { projectId: brand, from: "2026-03-01" });
      const [design, calls] = await sql<{ id: string }[]>`insert into tags (workspace_id, name) values (${workspaceId}, 'design'), (${workspaceId}, 'calls') returning id`;
      const tag = (id: string, { id: tagId }: { id: string }) => sql`insert into time_entry_tags (workspace_id, time_entry_id, tag_id) values (${workspaceId}, ${id}, ${tagId})`;

      expected = { minor: 0, unpricedSeconds: 0 };
      for (let i = 0; i < 130; i++) {
        const projectId = i < 60 ? web : i < 110 ? brand : unpriced;
        const at = new Date(Date.parse("2026-02-10T08:00:00Z") + i * 6 * 3_600_000);
        // Lengths whose rounding doesn't cancel out: rounded after the sum, both priced projects would be off.
        const [seconds, billable] = [601 + i * 36, i % 7 !== 0];
        const id = await entry({ at: at.toISOString(), seconds, billable, projectId, userId: i % 2 ? people.member : people.owner, description: `task ${i}` });
        if (i % 3 === 0) await tag(id, design!);
        if (i % 6 === 0) await tag(id, calls!);
        const perHour = projectId === web ? 8333 : projectId === unpriced ? null : at < new Date("2026-03-01T00:00:00Z") ? 6111 : 9999;
        if (billable && perHour === null) expected.unpricedSeconds += seconds;
        if (billable && perHour !== null) expected.minor += Math.floor((seconds * perHour + 1800) / 3600);
      }
      expect(expected.minor).toBeGreaterThan(0);
      expect(expected.unpricedSeconds).toBeGreaterThan(0);
    });

    it.each([
      ["project", "description"],
      ["client", "project"],
      ["user", "description"],
      ["project", null],
    ] as const)("by %s and %s: entries, rows, groups and both totals agree", async (group, sub) => {
      const report = await summary(group, sub);
      expect(report.amounts).toEqual({ currency: "USD", total: expected });
      expect(sumOf(report.groups)).toEqual(expected);
      if (sub) for (const g of report.groups) expect(sumOf(g.children)).toEqual(g.amount);
    });

    it("the folded row of a group is worth what it folds", async () => {
      const [shown, full] = [await summary("project", "description"), await summary("project", "description", YEAR, { everyDescription: true })];
      const [web, all] = [shown, full].map((r) => r.groups.find((g) => g.label === "Website")!.children);
      expect(web).toHaveLength(51);
      expect(web!.at(-1)).toMatchObject({ folded: 10, amount: sumOf(all!.slice(50)) });
      expect(web!.at(-1)!.amount!.minor).toBeGreaterThan(0);
      expect(full.amounts).toEqual(shown.amounts);
    });

    it("every page of the detailed report adds up to its total", async () => {
      const pages = [await detailed(1), await detailed(2), await detailed(3)];
      const entries = pages.flatMap((p) => p.entries);
      expect(entries).toHaveLength(130);
      for (const page of pages) expect(page.amounts).toEqual({ currency: "USD", total: expected });
      expect(entries.reduce((n, e) => n + (e.worth!.amountMinor ?? 0), 0)).toBe(expected.minor);
      expect(entries.reduce((n, e) => n + (e.worth!.amountMinor === null ? e.durationSeconds : 0), 0)).toBe(expected.unpricedSeconds);
    });

    it("under a tag level the rows add up to more, and neither the total nor a group above it moves", async () => {
      const [byTag, byProject, plain] = [await summary("tag", "user"), await summary("project", "tag"), await summary("project")];
      expect(byTag.amounts!.total).toEqual(expected);
      expect(sumOf(byTag.groups).minor).toBeGreaterThan(expected.minor);
      for (const g of byTag.groups) expect(sumOf(g.children)).toEqual(g.amount);
      expect(byProject.amounts!.total).toEqual(expected);
      expect(byProject.groups.map((g) => [g.label, g.amount])).toEqual(plain.groups.map((g) => [g.label, g.amount]));
    });

    it("with filters, both reports still give one total", async () => {
      const mine = { ...YEAR, filters: { ...NO_FILTERS, team: [people.member], billable: true } };
      const some = await total(mine);
      expect(some).toBeGreaterThan(0);
      expect(some).toBeLessThan(expected.minor);
      expect(await total({ ...YEAR, filters: { ...NO_FILTERS, billable: false } })).toBe(0);
    });
  });

  // The sums join the rates as ranges, and a page looks each of its entries up: two queries for one rule.
  it("a sum finds the same rate as the entry itself, in every scope and on both sides of every change", async () => {
    const [web, brand, other] = [await newProject(), await newProject(), await newProject()];
    await rate(1000, { from: "2026-02-01" });
    await rate(1100, { from: "2026-05-01" });
    await rate(2000, { userId: people.member, from: "2026-03-01" });
    await rate(null, { userId: people.member, from: "2026-06-01" });
    await rate(3000, { projectId: web, from: "2026-01-15" });
    await rate(null, { projectId: web, from: "2026-04-01" });
    await rate(3200, { projectId: web, from: "2026-07-01" });
    await rate(0, { projectId: brand, from: "2026-04-01" });
    // Neither counts: another currency, and a rate that was replaced.
    await rate(9000, { projectId: web, from: "2026-02-15", currency: "EUR" });
    await sql`insert into billable_rates (workspace_id, project_id, currency, rate_minor, effective_from, replaced_at) values (${workspaceId}, ${web}, 'USD', 9100, '2026-02-15Z', now())`;
    const starts = ["01-15", "02-01", "02-15", "03-01", "04-01", "05-01", "06-01", "07-01"].flatMap((day) => [`2026-${day}T00:00:00.000Z`, new Date(Date.parse(`2026-${day}T00:00:00Z`) - 1000).toISOString()]);
    for (const at of starts)
      for (const projectId of [web, brand, other, null])
        for (const userId of [people.member, people.owner]) await entry({ at, projectId, userId, description: `${starts.indexOf(at)} ${projectId} ${userId}` });

    const entries = [...(await detailed(1)).entries, ...(await detailed(2)).entries, ...(await detailed(3)).entries];
    const alone = new Map(entries.map((e) => [e.description, e.worth!.amountMinor]));
    const summed = (await summary("user", "description", YEAR, { everyDescription: true })).groups.flatMap((g) => g.children);
    expect(new Map(summed.map(({ label, amount }) => [label, amount!.unpricedSeconds > 0 ? null : amount!.minor]))).toEqual(alone);
    expect(alone.size).toBe(128);
    expect(new Set(alone.values())).toEqual(new Set([null, 0, 1000, 1100, 2000, 3000, 3200]));
  });

  it("gives the longest entry at the highest rate to the unit, and refuses a sum a number can't hold", async () => {
    await rate(1_000_000_000);
    await entry({ at: "2026-01-02T00:00:00Z", seconds: 999 * 3600 });
    expect(await total()).toBe(999_000_000_000);
    await sql`insert into time_entries (workspace_id, user_id, started_at, ended_at, duration_seconds, billable)
      select ${workspaceId}, ${people.member}, t, t + interval '999 hours', ${999 * 3600}, true from generate_series(1, 9100), (values ('2026-02-01Z'::timestamptz)) v(t)`;
    await expect(summary("project")).rejects.toThrow(/^An amount is too large to show\.$/);
    await expect(detailed()).rejects.toThrow(/^An amount is too large to show\.$/);
  });
});

describe("billable time without a rate", () => {
  it("is counted beside the amount, for a row with no rate, a partly priced one, and a rate of 0", async () => {
    const [none, partly, free] = [await newProject("none"), await newProject("partly"), await newProject("free")];
    await rate(5000, { projectId: partly, from: "2026-06-01" });
    await rate(0, { projectId: free });
    await entry({ at: "2026-07-01T09:00:00Z", projectId: none, seconds: 1800 });
    await entry({ at: "2026-07-01T09:00:00Z", projectId: none, seconds: 60, billable: false });
    await entry({ at: "2026-05-01T09:00:00Z", projectId: partly, seconds: 600 });
    await entry({ at: "2026-07-02T09:00:00Z", projectId: partly });
    await entry({ at: "2026-07-03T09:00:00Z", projectId: free });
    const report = await summary("project");
    expect(Object.fromEntries(report.groups.map((g) => [g.label, [g.billableSeconds, g.amount]]))).toEqual({
      none: [1800, { minor: 0, unpricedSeconds: 1800 }],
      partly: [4200, { minor: 5000, unpricedSeconds: 600 }],
      free: [3600, { minor: 0, unpricedSeconds: 0 }],
    });
    expect(report.amounts!.total).toEqual({ minor: 5000, unpricedSeconds: 2400 });
  });

  it("an entry without a rate has no amount; one that is not billable is worth 0 and has no rate", async () => {
    const priced = await newProject();
    await rate(5000, { projectId: priced });
    await entry({ at: "2026-07-03T09:00:00Z" });
    await entry({ at: "2026-07-02T09:00:00Z", projectId: priced, billable: false });
    expect((await detailed()).entries.map((e) => e.worth)).toEqual([{ rateMinor: null, amountMinor: null }, { rateMinor: null, amountMinor: 0 }]);
  });

  it("an empty range is worth 0", async () => {
    const nothing = { currency: "USD", total: { minor: 0, unpricedSeconds: 0 } };
    expect((await summary("project", "description")).amounts).toEqual(nothing);
    expect(await detailed()).toMatchObject({ entries: [], amounts: nothing });
  });
});

describe("one currency, of one moment", () => {
  it("after a change only the new currency's rates count, and time priced in the old one has no rate", async () => {
    const euros = await newProject("euros");
    await rate(5000);
    await rate(4000, { projectId: euros, currency: "EUR" });
    await entry({ at: "2026-07-01T09:00:00Z" });
    await entry({ at: "2026-07-02T09:00:00Z", projectId: euros });
    expect((await summary("project")).amounts).toEqual({ currency: "USD", total: { minor: 10_000, unpricedSeconds: 0 } });
    expect(await setCurrency(as("owner"), { from: "USD", to: "EUR", confirmed: true })).toEqual({ ok: true });
    const after = { currency: "EUR", total: { minor: 4000, unpricedSeconds: 3600 } };
    expect((await summary("project")).amounts).toEqual(after);
    expect((await detailed()).amounts).toEqual(after);
  });

  it.each([
    ["summary", () => summary("project")],
    ["detailed", () => detailed()],
  ])("%s: a rate changed while it loads is not half in it", async (_, read) => {
    await rate(5000);
    await entry({ at: "2026-07-01T09:00:00Z" });
    session.afterCurrency = async () => void (await sql`update billable_rates set rate_minor = 7000 where workspace_id = ${workspaceId}`);
    expect((await read()).amounts!.total.minor).toBe(5000);
    session.afterCurrency = null;
    expect((await read()).amounts!.total.minor).toBe(7000);
  });
});

describe("who gets amounts", () => {
  const MONEY = /amount|rate|currency|minor|priced|worth/i;
  /** Every key, text and number of a value, however deep, `undefined` ones included. */
  function contents(value: unknown): { keys: string[]; values: unknown[] } {
    if (value === null || typeof value !== "object" || value instanceof Date) return { keys: [], values: [value] };
    const inside = Object.values(value).map(contents);
    return { keys: [...(Array.isArray(value) ? [] : Object.keys(value)), ...inside.flatMap((c) => c.keys)], values: inside.flatMap((c) => c.values) };
  }
  const moneyIn = (value: unknown) => {
    const { keys, values } = contents(value);
    return { keys: [...new Set(keys.filter((key) => MONEY.test(key)))].sort(), values: values.filter((v) => v === 91_357 || v === "KWD") };
  };
  const NOTHING = { keys: [], values: [] };

  /** One hour at 91.357 KWD, so its rate, its amount and every sum are the same telling number. */
  beforeEach(async () => {
    await sql`update workspaces set currency = 'KWD' where id = ${workspaceId}`;
    await rate(91_357, { currency: "KWD" });
    await entry({ at: "2026-07-01T09:00:00Z", projectId: await newProject("Website"), description: "Wireframes" });
  });

  const reads: [string, string[], () => Promise<unknown>][] = [
    ["summary", ["amount", "amounts", "currency", "minor", "unpricedSeconds"], () => summary("project", "user")],
    ["summary with descriptions", ["amount", "amounts", "currency", "minor", "unpricedSeconds"], () => summary("project", "description")],
    ["summary by tag", ["amount", "amounts", "currency", "minor", "unpricedSeconds"], () => summary("user", "tag")],
    ["detailed", ["amountMinor", "amounts", "currency", "minor", "rateMinor", "unpricedSeconds", "worth"], () => detailed()],
  ];

  it.each(reads)("%s: an owner and an admin get them", async (_, keys, read) => {
    for (const role of ["owner", "admin"] as const) {
      as(role);
      const found = moneyIn(await read());
      expect(found.keys).toEqual(keys);
      expect(found.values).toEqual(expect.arrayContaining([91_357, "KWD"]));
    }
  });

  it.each(reads)("%s: a member gets no such key, rate, amount or currency", async (_, __, read) => {
    as("member");
    const result = await read();
    expect(contents(result).values).toContain(3600);
    expect(moneyIn(result)).toEqual(NOTHING);
  });

  it("neither does a member's week, file or log", async () => {
    const printed = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    as("member");
    expect(moneyIn(await getMyWeek({ week: "2026-07-01" }))).toEqual(NOTHING);
    for (const report of ["summary&group=project&sub=description", "detailed", "weekly&week=2026-07-01"]) {
      const response = await GET(new NextRequest(`http://localhost/reports/export?report=${report}&from=2026-06-29&to=2026-07-05`));
      const file = await response.text();
      expect(response.status, file).toBe(200);
      expect(file).toContain("1:00:00");
      expect(file).not.toMatch(/amount|\brate|currency|KWD|91[.,]?357/i);
    }
    for (const spy of printed) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});
