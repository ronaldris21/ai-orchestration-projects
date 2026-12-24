import { describe, expect, it } from "vitest";
import { generateWorkspace, generateWorkspaces, historyDates, summarize, validateSeedSpecs, validateWorkspaceSpec } from "./generate";
import { DEV_SPECS } from "./customers";
import { BRIGHTLINE_STUDIO, DEMO_CO, KESTREL_ACCOUNTING, NOMAD_DEV } from "./specs";
import { addDays, localDate, weekdayOf, zonedInstant } from "./tz";
import { EARLIEST_ENTRY_TIME } from "@/server/time-entry-input";
import type { EntryRow, GeneratedWorkspace, WorkspaceSpec } from "./types";

// Saturday 2026-12-05 in the evening in New York; Sunday 2026-12-06 in UTC.
const NOW = new Date("2026-12-06T04:30:00Z");
const opts = { seed: "test", now: NOW };

const demo = generateWorkspace(DEMO_CO, opts);

const entriesOf = (g: GeneratedWorkspace, userId: string): EntryRow[] => g.entries.filter((e) => e.userId === userId);
const userIdOf = (g: GeneratedWorkspace, email: string): string => {
  const u = g.users.find((x) => x.email === email);
  if (!u) throw new Error(`no user ${email}`);
  return u.id;
};
const minuteOfDay = (d: Date, tz: string): number => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return get("hour") * 60 + get("minute");
};
const tzOf = (g: GeneratedWorkspace, userId: string): string => {
  const u = g.users.find((x) => x.id === userId);
  if (!u) throw new Error("no user");
  return u.timezone;
};

describe("determinism", () => {
  it("the same seed and now give identical rows", () => {
    expect(generateWorkspace(DEMO_CO, opts)).toEqual(demo);
  });

  it("the same seed and now give identical rows for every dev spec in one run", () => {
    expect(generateWorkspaces(DEV_SPECS, opts)).toEqual(generateWorkspaces(DEV_SPECS, opts));
  });

  it("a different seed gives different rows; so does a different now", () => {
    expect(generateWorkspace(DEMO_CO, { ...opts, seed: "other" }).entries).not.toEqual(demo.entries);
    expect(generateWorkspace(DEMO_CO, { ...opts, now: new Date("2026-12-13T04:30:00Z") }).entries).not.toEqual(demo.entries);
  });

  it("does not depend on the host time zone", () => {
    const before = process.env.TZ;
    process.env.TZ = "Pacific/Kiritimati";
    try {
      expect(generateWorkspace(DEMO_CO, opts)).toEqual(demo);
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  it("another workspace in the same run does not change this one's rows", () => {
    const alone = generateWorkspace(BRIGHTLINE_STUDIO, opts);
    const together = generateWorkspaces(DEV_SPECS, opts).find((g) => g.key === "brightline-studio");
    expect(together).toEqual(alone);
  });

  it("rowIdSeed changes every id but the workspace and user ids, and nothing else", () => {
    const other = generateWorkspace(DEMO_CO, { ...opts, rowIdSeed: "run-2" });
    expect(other.workspace).toEqual(demo.workspace);
    expect(other.users).toEqual(demo.users);
    expect(generateWorkspace(DEMO_CO, { ...opts, rowIdSeed: "" })).toEqual(demo);
    const rowIds = (g: GeneratedWorkspace) => [...g.clients, ...g.projects, ...g.tags, ...g.entries].map((r) => r.id);
    const mine = new Set(rowIds(demo));
    expect(rowIds(other).filter((id) => mine.has(id))).toEqual([]);
    const strip = (g: GeneratedWorkspace) => g.entries.map((e) => ({ ...e, id: "", projectId: null }));
    expect(strip(other)).toEqual(strip(demo));
    expect(other.entries.map((e) => other.projects.findIndex((p) => p.id === e.projectId))).toEqual(demo.entries.map((e) => demo.projects.findIndex((p) => p.id === e.projectId)));
    expect(other.entryTags.map((t) => other.tags.findIndex((x) => x.id === t.tagId))).toEqual(demo.entryTags.map((t) => demo.tags.findIndex((x) => x.id === t.tagId)));
  });

  it("ids are unique and well formed", () => {
    const ids = [demo.workspace.id, ...demo.clients.map((c) => c.id), ...demo.projects.map((p) => p.id), ...demo.tags.map((t) => t.id), ...demo.entries.map((e) => e.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(demo.users.map((u) => u.id)).size).toBe(demo.users.length);
    for (const u of demo.users) expect(u.id).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("Demo Co shape", () => {
  it("has 6 members, 4 clients, 10 projects and 6 tags", () => {
    expect(demo.workspace.name).toBe("Demo Co");
    expect(demo.users).toHaveLength(6);
    expect(demo.members).toHaveLength(6);
    expect(demo.clients).toHaveLength(4);
    expect(demo.projects).toHaveLength(10);
    expect(demo.tags).toHaveLength(6);
    expect(demo.members.filter((m) => m.role === "owner")).toHaveLength(1);
  });

  it("has a few thousand hours' worth of 8 weeks of entries", () => {
    expect(demo.entries.length).toBeGreaterThan(800);
    expect(demo.entries.length).toBeLessThan(1600);
  });

  it("all rows belong to the workspace and reference rows that exist", () => {
    const users = new Set(demo.users.map((u) => u.id));
    const projects = new Set(demo.projects.map((p) => p.id));
    const clients = new Set(demo.clients.map((c) => c.id));
    const tags = new Set(demo.tags.map((t) => t.id));
    const entries = new Set(demo.entries.map((e) => e.id));
    for (const m of demo.members) expect(m.workspaceId).toBe(demo.workspace.id);
    for (const c of demo.clients) expect(c.workspaceId).toBe(demo.workspace.id);
    for (const p of demo.projects) {
      expect(p.workspaceId).toBe(demo.workspace.id);
      if (p.clientId !== null) expect(clients.has(p.clientId)).toBe(true);
      expect(p.color).toMatch(/^#[0-9a-f]{6}$/);
    }
    for (const t of demo.tags) expect(t.workspaceId).toBe(demo.workspace.id);
    for (const e of demo.entries) {
      expect(e.workspaceId).toBe(demo.workspace.id);
      expect(users.has(e.userId)).toBe(true);
      expect(e.createdBy).toBe(e.userId);
      if (e.projectId !== null) expect(projects.has(e.projectId)).toBe(true);
    }
    const seen = new Set<string>();
    for (const et of demo.entryTags) {
      expect(et.workspaceId).toBe(demo.workspace.id);
      expect(entries.has(et.entryId)).toBe(true);
      expect(tags.has(et.tagId)).toBe(true);
      const key = `${et.entryId}:${et.tagId}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it("only the project's own client is referenced; projects without a client exist", () => {
    expect(demo.projects.filter((p) => p.clientId === null).map((p) => p.name).sort()).toEqual(["Internal ops", "Learning"]);
  });
});

describe("entries: time rules", () => {
  it("every entry has duration_seconds = end - start, in whole seconds, and is positive", () => {
    for (const e of demo.entries) {
      expect(e.startedAt.getTime() % 1000).toBe(0);
      expect(e.endedAt.getTime() % 1000).toBe(0);
      expect(e.durationSeconds).toBe((e.endedAt.getTime() - e.startedAt.getTime()) / 1000);
      expect(e.durationSeconds).toBeGreaterThanOrEqual(5 * 60);
      expect(e.durationSeconds).toBeLessThanOrEqual(5 * 3600);
      expect(e.endedAt.getTime()).toBeGreaterThan(e.startedAt.getTime());
    }
  });

  it("never has a running timer, and nothing ends in the future", () => {
    for (const e of demo.entries) {
      expect(e.endedAt).toBeInstanceOf(Date);
      expect(e.endedAt.getTime()).toBeLessThanOrEqual(NOW.getTime());
    }
  });

  it("no two entries of one user overlap", () => {
    for (const u of demo.users) {
      const rows = entriesOf(demo, u.id).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
      for (let i = 1; i < rows.length; i++) {
        expect(rows[i].startedAt.getTime(), `${u.email} entry ${i}`).toBeGreaterThanOrEqual(rows[i - 1].endedAt.getTime());
      }
    }
  });

  it("are ordered by start time", () => {
    for (let i = 1; i < demo.entries.length; i++) {
      expect(demo.entries[i].startedAt.getTime()).toBeGreaterThanOrEqual(demo.entries[i - 1].startedAt.getTime());
    }
  });

  it("start inside the requested range: the 56 local days ending yesterday, in each member's own zone", () => {
    for (const u of demo.users) {
      const { first, last } = historyDates(NOW, 8, u.timezone);
      expect(daysBetween(first, last)).toBe(55);
      for (const e of entriesOf(demo, u.id)) {
        const day = localDate(e.startedAt.getTime(), u.timezone);
        expect(day >= first && day <= last, `${u.email} ${day} in ${first}..${last}`).toBe(true);
      }
    }
  });

  it("members in different zones get different 'yesterday' boundaries (Auckland is a day ahead of New York)", () => {
    // 04:30Z is still Saturday evening in New York (today = Dec 5) but already Sunday afternoon in Auckland (Dec 6).
    expect(historyDates(NOW, 8, "America/New_York").last).toBe("2026-12-04");
    expect(historyDates(NOW, 8, "Pacific/Auckland").last).toBe("2026-12-05");
    expect(historyDates(NOW, 8, "UTC").first).toBe("2026-10-11");
  });

  it("zero weeks means no entries but the rest still exists", () => {
    const empty = generateWorkspace({ ...DEMO_CO, weeks: 0 }, opts);
    expect(empty.entries).toEqual([]);
    expect(empty.entryTags).toEqual([]);
    expect(empty.projects).toHaveLength(10);
  });

  it("sit on workdays, mostly 9:00–18:00 local", () => {
    let inHours = 0;
    for (const e of demo.entries) {
      const tz = tzOf(demo, e.userId);
      const m = minuteOfDay(e.startedAt, tz);
      if (m >= 8 * 60 && m <= 18 * 60) inHours++;
    }
    expect(inHours / demo.entries.length).toBeGreaterThan(0.93);
  });

  it("members only work their own workdays (Sam: Mon–Thu, the rest: Mon–Fri), apart from the owner's last day", () => {
    const sam = userIdOf(demo, "sam@demo.hourglass.test");
    for (const e of entriesOf(demo, sam)) expect([1, 2, 3, 4]).toContain(weekdayOf(localDate(e.startedAt.getTime(), "Europe/London")));
    for (const u of demo.users) {
      if (u.email === "demo@hourglass.test") continue;
      for (const e of entriesOf(demo, u.id)) {
        const wd = weekdayOf(localDate(e.startedAt.getTime(), u.timezone));
        expect(wd >= 1 && wd <= 5, `${u.email} worked on weekday ${wd}`).toBe(true);
      }
    }
  });

  it("has 3–8 entries on every day someone worked", () => {
    for (const u of demo.users) {
      const perDay = new Map<string, number>();
      for (const e of entriesOf(demo, u.id)) {
        const day = localDate(e.startedAt.getTime(), u.timezone);
        perDay.set(day, (perDay.get(day) ?? 0) + 1);
      }
      for (const [day, n] of perDay) {
        expect(n, `${u.email} on ${day}`).toBeGreaterThanOrEqual(3);
        expect(n, `${u.email} on ${day}`).toBeLessThanOrEqual(8);
      }
    }
  });

  it("leaves a lunch gap: no entry spans 12:30–13:00 local on a normal day", () => {
    let covering = 0;
    let days = 0;
    for (const u of demo.users) {
      const byDay = new Map<string, EntryRow[]>();
      for (const e of entriesOf(demo, u.id)) {
        const day = localDate(e.startedAt.getTime(), u.timezone);
        byDay.set(day, [...(byDay.get(day) ?? []), e]);
      }
      for (const [day, rows] of byDay) {
        days++;
        const noon = zonedInstant(day, 12 * 60 + 45, u.timezone);
        if (rows.some((e) => e.startedAt.getTime() <= noon && e.endedAt.getTime() > noon)) covering++;
      }
    }
    // Lunch starts 12:15 ± 30 min and lasts 30–60 min, so 12:45 is usually free, but not always.
    expect(covering / days).toBeLessThan(0.35);
  });

  it("leaves some days idle gaps: daily totals vary and average 4.5–7.5h", () => {
    const totals: number[] = [];
    for (const u of demo.users) {
      const byDay = new Map<string, number>();
      for (const e of entriesOf(demo, u.id)) {
        const day = localDate(e.startedAt.getTime(), u.timezone);
        byDay.set(day, (byDay.get(day) ?? 0) + e.durationSeconds);
      }
      totals.push(...byDay.values());
    }
    const avgHours = totals.reduce((a, b) => a + b, 0) / totals.length / 3600;
    expect(avgHours).toBeGreaterThan(4.5);
    expect(avgHours).toBeLessThan(7.5);
    expect(Math.max(...totals) - Math.min(...totals)).toBeGreaterThan(3 * 3600);
  });

  it("some entries cross local midnight (a few per member), and they belong to their start day", () => {
    let crossing = 0;
    for (const u of demo.users) {
      const rows = entriesOf(demo, u.id).filter((e) => localDate(e.startedAt.getTime(), u.timezone) !== localDate(e.endedAt.getTime(), u.timezone));
      expect(rows.length, u.email).toBeGreaterThanOrEqual(1);
      expect(rows.length, u.email).toBeLessThanOrEqual(5);
      crossing += rows.length;
      for (const e of rows) {
        expect(minuteOfDay(e.startedAt, u.timezone)).toBeGreaterThanOrEqual(22 * 60);
        expect(e.durationSeconds).toBeLessThanOrEqual(4 * 3600);
      }
    }
    expect(crossing).toBeGreaterThanOrEqual(6);
  });

  it("has a few missing workdays (vacation) per member, but not many", () => {
    for (const u of demo.users) {
      if (u.email === "sam@demo.hourglass.test") continue;
      const { first, last } = historyDates(NOW, 8, u.timezone);
      const worked = new Set(entriesOf(demo, u.id).map((e) => localDate(e.startedAt.getTime(), u.timezone)));
      let workdays = 0;
      let missing = 0;
      for (let d = first; d <= last; d = addDays(d, 1)) {
        const wd = weekdayOf(d);
        if (wd === 0 || wd === 6) continue;
        workdays++;
        if (!worked.has(d)) missing++;
      }
      expect(missing, `${u.email} missing days`).toBeGreaterThanOrEqual(1);
      expect(missing / workdays, `${u.email} missing share`).toBeLessThan(0.2);
    }
  });

  it.each(["a", "b", "c", "d", "e", "f"])("the last workdays are never vacation, so the latest history is always populated (seed %s)", (seed) => {
    const g = generateWorkspace(DEMO_CO, { seed, now: NOW });
    for (const u of g.users) {
      const days = new Set(entriesOf(g, u.id).map((e) => localDate(e.startedAt.getTime(), u.timezone)));
      const { last } = historyDates(NOW, 8, u.timezone);
      let seen = 0;
      for (let d = last, n = 0; n < 7 && seen < 3; d = addDays(d, -1), n++) {
        const wd = weekdayOf(d);
        const works = u.email === "sam@demo.hourglass.test" ? wd >= 1 && wd <= 4 : wd >= 1 && wd <= 5;
        if (!works) continue;
        seen++;
        expect(days.has(d), `${seed} ${u.email} ${d}`).toBe(true);
      }
    }
  });

  it.each(Array.from({ length: 14 }, (_, i) => i))("the demo login has entries 'Yesterday', whatever weekday today is (day +%i)", (i) => {
    const now = new Date(NOW.getTime() + i * 86_400_000);
    const g = generateWorkspace(DEMO_CO, { seed: "dev", now });
    const demoId = userIdOf(g, "demo@hourglass.test");
    const yesterday = historyDates(now, 8, "America/New_York").last;
    const n = entriesOf(g, demoId).filter((e) => localDate(e.startedAt.getTime(), "America/New_York") === yesterday).length;
    expect(n, `now=${now.toISOString()} yesterday=${yesterday}`).toBeGreaterThanOrEqual(3);
  });
});

describe("entries: projects, tags, billable, descriptions", () => {
  const share = (g: GeneratedWorkspace, f: (e: EntryRow) => boolean) => g.entries.filter(f).length / g.entries.length;

  it.each(DEV_SPECS.filter((s) => s.weeks > 0).map((s) => [s.key, s] as const))("%s: project share is within 80–90% (target 85%)", (_k, spec) => {
    const g = generateWorkspace(spec, opts);
    expect(share(g, (e) => e.projectId !== null)).toBeGreaterThanOrEqual(0.8);
    expect(share(g, (e) => e.projectId !== null)).toBeLessThanOrEqual(0.9);
  });

  it("is exact to the entry, not just on average", () => {
    const withProject = demo.entries.filter((e) => e.projectId !== null).length;
    expect(withProject).toBe(Math.round(0.85 * demo.entries.length));
  });

  it("about 60% of entries have one or two tags, never more, never the same tag twice", () => {
    const perEntry = new Map<string, string[]>();
    for (const et of demo.entryTags) perEntry.set(et.entryId, [...(perEntry.get(et.entryId) ?? []), et.tagId]);
    expect(perEntry.size / demo.entries.length).toBeGreaterThan(0.58);
    expect(perEntry.size / demo.entries.length).toBeLessThan(0.62);
    const sizes = [...perEntry.values()].map((t) => t.length);
    expect(Math.max(...sizes)).toBe(2);
    expect(Math.min(...sizes)).toBe(1);
    for (const t of perEntry.values()) expect(new Set(t).size).toBe(t.length);
    // Mostly one tag
    expect(sizes.filter((n) => n === 2).length / sizes.length).toBeGreaterThan(0.2);
    expect(sizes.filter((n) => n === 2).length / sizes.length).toBeLessThan(0.4);
  });

  it("all tags get used, the heavier ones more", () => {
    const counts = new Map<string, number>();
    for (const et of demo.entryTags) counts.set(et.tagId, (counts.get(et.tagId) ?? 0) + 1);
    expect(counts.size).toBe(6);
    const byName = (name: string) => counts.get(demo.tags.find((t) => t.name === name)?.id ?? "") ?? 0;
    expect(byName("meeting")).toBeGreaterThan(byName("urgent"));
  });

  it("a workspace without tags gets no entry tags", () => {
    const g = generateWorkspace({ ...DEMO_CO, tags: [] }, opts);
    expect(g.entryTags).toEqual([]);
  });

  it("billable follows the project default with ~10% exceptions; entries without a project are not billable", () => {
    const defaults = new Map(DEMO_CO.projects.map((p, i) => [demo.projects[i].id, p.billableByDefault]));
    const withProject = demo.entries.filter((e) => e.projectId !== null);
    const exceptions = withProject.filter((e) => e.billable !== defaults.get(e.projectId as string));
    expect(exceptions.length).toBe(Math.round(0.1 * withProject.length));
    expect(demo.entries.filter((e) => e.projectId === null).every((e) => !e.billable)).toBe(true);
    // Both directions occur
    expect(exceptions.some((e) => e.billable)).toBe(true);
    expect(exceptions.some((e) => !e.billable)).toBe(true);
  });

  it("descriptions come from the project's own list; entries without a project use the generic list", () => {
    const lists = new Map(DEMO_CO.projects.map((p, i) => [demo.projects[i].id, new Set(p.descriptions)]));
    for (const e of demo.entries) {
      if (e.projectId === null) expect(["Email and admin", "Planning", "Team sync", "Internal meeting", "Research", "Inbox cleanup"]).toContain(e.description);
      else expect(lists.get(e.projectId)?.has(e.description), `${e.description}`).toBe(true);
    }
  });

  it("descriptions are not repeated back to back for one user", () => {
    let same = 0;
    let pairs = 0;
    for (const u of demo.users) {
      const rows = entriesOf(demo, u.id);
      for (let i = 1; i < rows.length; i++) {
        pairs++;
        if (rows[i].description === rows[i - 1].description) same++;
      }
    }
    expect(same / pairs).toBeLessThan(0.12);
  });

  it("members only track the projects they work on", () => {
    const hannah = userIdOf(demo, "hannah@demo.hourglass.test");
    const allowed = new Set(DEMO_CO.members.find((m) => m.key === "hannah")?.projectKeys?.map((k) => demo.projects[DEMO_CO.projects.findIndex((p) => p.key === k)].id));
    const used = new Set(entriesOf(demo, hannah).flatMap((e) => (e.projectId ? [e.projectId] : [])));
    expect(used.size).toBeGreaterThan(1);
    for (const id of used) expect(allowed.has(id)).toBe(true);
  });

  it("every project gets some time, the heavier ones more", () => {
    const seconds = new Map<string, number>();
    for (const e of demo.entries) if (e.projectId) seconds.set(e.projectId, (seconds.get(e.projectId) ?? 0) + e.durationSeconds);
    expect(seconds.size).toBe(10);
    const of = (key: string) => seconds.get(demo.projects[DEMO_CO.projects.findIndex((p) => p.key === key)].id) ?? 0;
    expect(of("acme-website")).toBeGreaterThan(of("internal-learning"));
  });

  it("during a day, work clusters on a few projects", () => {
    const u = userIdOf(demo, "demo@hourglass.test");
    const byDay = new Map<string, Set<string>>();
    for (const e of entriesOf(demo, u)) {
      const day = localDate(e.startedAt.getTime(), "America/New_York");
      if (e.projectId) byDay.set(day, (byDay.get(day) ?? new Set()).add(e.projectId));
    }
    const avg = [...byDay.values()].reduce((s, p) => s + p.size, 0) / byDay.size;
    expect(avg).toBeLessThan(4.5);
  });
});

describe("invariants hold across seeds, dates (DST changes) and workspaces", () => {
  const nows = [
    "2026-03-09T12:00:00Z", // day after US spring forward
    "2026-04-07T03:00:00Z", // after Auckland fall back
    "2026-10-26T12:00:00Z", // day after EU fall back
    "2026-11-02T12:00:00Z", // day after US fall back
    "2027-03-29T23:30:00Z", // EU spring forward
    "2028-03-01T00:30:00Z", // leap day just passed
  ];
  const cases = nows.flatMap((now) => ["s1", "s2"].map((seed) => [now, seed] as const));
  it.each(cases)("now=%s seed=%s", (now, seed) => {
    for (const g of generateWorkspaces(DEV_SPECS, { seed, now: new Date(now) })) {
      const nowMs = new Date(now).getTime();
      const byUser = new Map<string, EntryRow[]>();
      for (const e of g.entries) {
        expect(e.durationSeconds).toBe((e.endedAt.getTime() - e.startedAt.getTime()) / 1000);
        expect(e.durationSeconds).toBeGreaterThan(0);
        expect(e.endedAt.getTime()).toBeLessThanOrEqual(nowMs);
        byUser.set(e.userId, [...(byUser.get(e.userId) ?? []), e]);
      }
      for (const [userId, rows] of byUser) {
        rows.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
        for (let i = 1; i < rows.length; i++) {
          expect(rows[i].startedAt.getTime(), `${g.key} ${userId}`).toBeGreaterThanOrEqual(rows[i - 1].endedAt.getTime());
        }
      }
      if (g.entries.length === 0) continue;
      const withProject = g.entries.filter((e) => e.projectId !== null).length / g.entries.length;
      expect(withProject).toBeGreaterThanOrEqual(0.8);
      expect(withProject).toBeLessThanOrEqual(0.9);
    }
  });
});

describe("customer workspaces", () => {
  const brightline = generateWorkspace(BRIGHTLINE_STUDIO, opts);
  const nomad = generateWorkspace(NOMAD_DEV, opts);
  const kestrel = generateWorkspace(KESTREL_ACCOUNTING, opts);

  it("Brightline: 5 people, 4 clients, 8 billable projects, 4 tags", () => {
    expect(brightline.users).toHaveLength(5);
    expect(brightline.clients).toHaveLength(4);
    expect(brightline.projects).toHaveLength(8);
    expect(brightline.projects.every((p) => p.billableByDefault)).toBe(true);
    expect(brightline.tags.map((t) => t.name).sort()).toEqual(["admin", "design", "meeting", "revisions"]);
  });

  it.each(["test", "a", "b", "c", "d", "e", "f", "g", "h", "dev", "prod"])("Brightline's last full week is between 120h and 200h (seed %s)", (seed) => {
    // Monday 2026-11-23 – Sunday 2026-11-29 is complete in every member's zone at NOW.
    const g = generateWorkspace(BRIGHTLINE_STUDIO, { seed, now: NOW });
    const hours =
      g.entries
        .filter((e) => {
          const day = localDate(e.startedAt.getTime(), tzOf(g, e.userId));
          return day >= "2026-11-23" && day <= "2026-11-29";
        })
        .reduce((s, e) => s + e.durationSeconds, 0) / 3600;
    expect(hours, `seed ${seed}`).toBeGreaterThan(120);
    expect(hours, `seed ${seed}`).toBeLessThan(200);
  });

  it("Nomad: a solo owner, 4 clients with 1–2 projects each, long timer days", () => {
    expect(nomad.users).toHaveLength(1);
    expect(nomad.clients).toHaveLength(4);
    for (const c of nomad.clients) {
      const n = nomad.projects.filter((p) => p.clientId === c.id).length;
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(2);
    }
    const perDay = new Map<string, number>();
    for (const e of nomad.entries) {
      const day = localDate(e.startedAt.getTime(), "America/Bogota");
      perDay.set(day, (perDay.get(day) ?? 0) + e.durationSeconds);
    }
    const avg = [...perDay.values()].reduce((a, b) => a + b, 0) / perDay.size / 3600;
    expect(avg).toBeGreaterThan(6.5);
    expect(avg).toBeLessThan(9.5);
  });

  it("Nomad: evenings show up, and exactly one week is tracked from Lisbon", () => {
    const evenings = nomad.entries.filter((e) => minuteOfDay(e.startedAt, "America/Bogota") >= 19 * 60 + 30).length;
    expect(evenings).toBeGreaterThan(5);
    // For each date, the first entry's start time in Lisbon vs Bogota decides where the work was done.
    const first = new Map<string, EntryRow>();
    for (const e of nomad.entries) {
      const day = localDate(e.startedAt.getTime(), "America/Bogota");
      const prev = first.get(day);
      if (!prev || e.startedAt < prev.startedAt) first.set(day, e);
    }
    const { last } = historyDates(NOW, 8, "America/Bogota");
    const today = addDays(last, 1);
    const travelDates = new Set(Array.from({ length: 7 }, (_, i) => addDays(today, -24 + i)));
    let lisbonDays = 0;
    for (const [day, e] of first) {
      const lisbon = minuteOfDay(e.startedAt, "Europe/Lisbon");
      const bogota = minuteOfDay(e.startedAt, "America/Bogota");
      if (travelDates.has(day)) {
        if (lisbon >= 7.5 * 60 && lisbon <= 9.9 * 60) lisbonDays++;
        expect(bogota, day).toBeLessThan(7 * 60); // 08:00 Lisbon is 03:00 in Bogota
      } else {
        expect(bogota, day).toBeGreaterThanOrEqual(7.5 * 60);
        expect(bogota, day).toBeLessThanOrEqual(9.9 * 60);
      }
    }
    expect(lisbonDays).toBeGreaterThanOrEqual(3);
  });

  it("Kestrel: 4 people (the founder has no login), 10 clients, Bookkeeping/Payroll/Tax prep projects", () => {
    expect(kestrel.users).toHaveLength(4);
    expect(kestrel.users.filter((u) => !u.hasLogin).map((u) => u.email)).toEqual(["founder@kestrel.test", "ines@kestrel.test", "tobias@kestrel.test"]);
    expect(kestrel.members.map((m) => m.role).sort()).toEqual(["admin", "member", "member", "owner"]);
    expect(kestrel.clients).toHaveLength(10);
    expect(new Set(kestrel.projects.map((p) => p.name))).toEqual(new Set(["Bookkeeping", "Payroll", "Tax prep"]));
    for (const c of kestrel.clients) expect(kestrel.projects.some((p) => p.clientId === c.id && p.name === "Bookkeeping")).toBe(true);
  });
});

describe("validation", () => {
  const bad = (patch: Partial<WorkspaceSpec>): string[] => validateWorkspaceSpec({ ...DEMO_CO, ...patch });

  it("accepts every shipped spec", () => {
    expect(validateSeedSpecs(DEV_SPECS)).toEqual([]);
  });

  it.each([
    ["a duplicate member email", { members: [DEMO_CO.members[0], { ...DEMO_CO.members[1], email: "DEMO@hourglass.test" }] }, /duplicate member email/],
    ["no owner", { members: DEMO_CO.members.map((m) => ({ ...m, role: "member" as const })) }, /exactly one owner/],
    ["two owners", { members: DEMO_CO.members.map((m) => ({ ...m, role: "owner" as const })) }, /exactly one owner/],
    ["an unknown time zone", { members: [{ ...DEMO_CO.members[0], timeZone: "Mars/Olympus" }] }, /unknown time zone/],
    ["a project of an unknown client", { projects: [{ ...DEMO_CO.projects[0], clientKey: "nobody" }] }, /unknown client/],
    ["a bad project color", { projects: [{ ...DEMO_CO.projects[0], color: "#ABCDEF" }] }, /color/],
    ["a project with no descriptions", { projects: [{ ...DEMO_CO.projects[0], descriptions: [] }] }, /description/],
    ["a member on an unknown project", { members: [{ ...DEMO_CO.members[0], projectKeys: ["nope"] }] }, /unknown project/],
    ["duplicate tag names", { tags: [{ key: "a", name: "Bug" }, { key: "b", name: "bug" }] }, /duplicate tag name/],
    ["a bad slug", { key: "Demo Co" }, /slug/],
    ["negative weeks", { weeks: -1 }, /weeks/],
    ["a share above 1", { projectShare: 1.2 }, /projectShare/],
    ["too many entries per day", { members: [{ ...DEMO_CO.members[0], pattern: { entriesPerDay: [3, 12] } }] }, /entriesPerDay/],
    ["a day that ends before it starts", { members: [{ ...DEMO_CO.members[0], pattern: { startHour: 19, endHour: 12 } }] }, /startHour/],
  ] as [string, Partial<WorkspaceSpec>, RegExp][])("rejects %s", (_label, patch, message) => {
    expect(bad(patch).join("\n")).toMatch(message);
  });

  it("generateWorkspace throws on an invalid spec instead of producing partial rows", () => {
    expect(() => generateWorkspace({ ...DEMO_CO, key: "BAD KEY" }, opts)).toThrow(/Invalid workspace spec/);
  });

  it("rejects an email used in two workspaces", () => {
    const clash = { ...BRIGHTLINE_STUDIO, key: "other", members: [{ ...BRIGHTLINE_STUDIO.members[0], email: "demo@hourglass.test" }, ...BRIGHTLINE_STUDIO.members.slice(1)] };
    expect(validateSeedSpecs([DEMO_CO, clash]).join("\n")).toMatch(/more than one workspace/);
    expect(() => generateWorkspaces([DEMO_CO, clash], opts)).toThrow(/Invalid seed specs/);
  });

  it("rejects duplicate workspace keys", () => {
    expect(validateSeedSpecs([DEMO_CO, DEMO_CO]).join("\n")).toMatch(/duplicate workspace key/);
  });
});

describe("rates", () => {
  const withoutRates = <T extends object>(spec: T) => ({ ...spec, rates: undefined });

  it("Demo Co has workspace, project and member rates, and they change no other row", () => {
    const plain = generateWorkspace({ ...withoutRates(DEMO_CO), members: DEMO_CO.members.map(withoutRates), projects: DEMO_CO.projects.map(withoutRates) }, opts);
    expect({ ...demo, rates: [] }).toEqual(plain);

    const project = (id: string | null) => demo.projects.find((p) => p.id === id)?.name;
    const email = (id: string | null) => demo.users.find((u) => u.id === id)?.email;
    // Midnight in the owner's zone (New York), four weeks before the last day of history.
    const later = new Date("2026-11-06T05:00:00Z");
    expect(demo.rates.map((r) => [project(r.projectId) ?? email(r.userId) ?? "workspace", r.rateMinor, r.effectiveFrom])).toEqual([
      ["workspace", 7500, EARLIEST_ENTRY_TIME],
      ["priya@demo.hourglass.test", 9500, EARLIEST_ENTRY_TIME],
      ["Website redesign", 11_000, EARLIEST_ENTRY_TIME],
      ["Website redesign", 12_000, later],
      ["Support retainer", 9000, EARLIEST_ENTRY_TIME],
    ]);
    const ownerId = demo.users[0].id;
    for (const r of demo.rates) expect(r).toMatchObject({ workspaceId: demo.workspace.id, currency: "USD", createdBy: ownerId });
  });

  it.each([
    ["a negative rate", [{ minor: -1 }], /rate must be/],
    ["a rate over the highest", [{ minor: 1_000_000_001 }], /rate must be/],
    ["a rate that is not a whole number", [{ minor: 0.5 }], /rate must be/],
    ["a start in the future", [{ minor: 1, weeksAgo: -1 }], /weeksAgo/],
    ["two rates from the beginning", [{ minor: 1 }, { minor: 2 }], /same start/],
    ["two rates with one start", [{ minor: 1, weeksAgo: 2 }, { minor: null, weeksAgo: 2 }], /same start/],
  ])("refuses %s, in any scope", (_, rates, message) => {
    const [first, ...members] = DEMO_CO.members;
    const [site, ...projects] = DEMO_CO.projects;
    for (const patch of [{ rates }, { members: [{ ...first, rates }, ...members] }, { projects: [{ ...site, rates }, ...projects] }]) {
      expect(validateWorkspaceSpec({ ...DEMO_CO, ...patch }).join("\n")).toMatch(message);
    }
  });
});

describe("summarize", () => {
  it("counts rows per table and adds up the hours", () => {
    const s = summarize([demo]);
    expect(s).toMatchObject({ workspaces: 1, users: 6, members: 6, clients: 4, projects: 10, tags: 6, entries: demo.entries.length, entryTags: demo.entryTags.length });
    expect(s.totalHours).toBeCloseTo(demo.entries.reduce((a, e) => a + e.durationSeconds, 0) / 3600, 0);
  });

  it("adds up several workspaces", () => {
    const all = generateWorkspaces(DEV_SPECS, opts);
    expect(summarize(all).entries).toBe(all.reduce((n, g) => n + g.entries.length, 0));
    expect(summarize(all).workspaces).toBe(13);
  });
});

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}
