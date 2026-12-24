/**
 * Deterministic generator of realistic workspace history. Pure: no DB, no clock, no host time zone.
 *
 *   generateWorkspace(spec, { seed, now })  →  plain rows for users, members, clients, projects, tags, entries, entry tags
 *
 * Ownership ids (the workspace and its users) come from `${seed}|${spec.key}`, so they never depend on `now` or on
 * `rowIdSeed`. Every other id comes from `rowIdSeed`'s own stream: nobody can pre-plant a row that collides with it.
 *
 * Realism rules (CLK-17): entries sit on workdays around 9:00–18:00 in each member's own time zone, 3–8 a day with a
 * lunch gap, and never overlap for one user; ~85% have a project, ~60% have one or two tags, billable follows the
 * project default with ~10% exceptions; descriptions come from a per-project list; a few entries cross midnight and a
 * few workdays are missing (vacation). The shares are met exactly (rounded), not just on average.
 */
import { layoutDay, type Slot } from "./layout";
import { DEFAULT_GENERIC_DESCRIPTIONS, DEFAULT_PATTERN } from "./pattern";
import { createRng, type Rng } from "./rng";
import { addDays, daysBetween, localDate, weekdayOf, zonedInstant } from "./tz";
import type {
  ClientRow,
  EntryRow,
  EntryTagRow,
  GenerateOptions,
  GeneratedWorkspace,
  MemberRow,
  MemberSpec,
  ProjectRow,
  ProjectSpec,
  RateRow,
  RateSpec,
  TagRow,
  UserRow,
  WorkPattern,
  WorkspaceSpec,
} from "./types";
import { validateSeedSpecs, validateWorkspaceSpec } from "./validate";

export { DEFAULT_GENERIC_DESCRIPTIONS, DEFAULT_PATTERN } from "./pattern";
export { validateSeedSpecs, validateWorkspaceSpec } from "./validate";

const LAST_PROTECTED_WORKDAYS = 3;
/** The start of all time tracking: `EARLIEST_ENTRY_TIME`, which this pure module can't import from the server. */
const BEGINNING = new Date("2000-01-01T00:00:00Z");

type Draft = { userId: string; startMs: number; endMs: number; focus: readonly ProjectSpec[]; pool: readonly ProjectSpec[] };

function pickBlocks(r: Rng, count: number, workdayCount: number): Set<number> {
  const blocked = new Set<number>();
  const usable = workdayCount - LAST_PROTECTED_WORKDAYS;
  if (usable <= 0) return blocked;
  for (let b = 0; b < count; b++) {
    const first = r.int(0, usable - 1);
    const length = r.int(1, 3);
    for (let i = first; i < Math.min(usable, first + length); i++) blocked.add(i);
  }
  return blocked;
}

/** The first and last civil date of history for a member whose home zone is `timeZone`. */
export function historyDates(now: Date, weeks: number, timeZone: string): { first: string; last: string } {
  const today = localDate(now.getTime(), timeZone);
  return { first: addDays(today, -7 * weeks), last: addDays(today, -1) };
}

type MemberContext = { spec: WorkspaceSpec; opts: GenerateOptions; rng: Rng };

type Calendar = { dates: string[]; workdays: string[]; vacation: Set<string>; midnightDays: Set<string>; last: string; today: string };

function memberCalendar(member: MemberSpec, pattern: WorkPattern, c: MemberContext, r: Rng): Calendar {
  const { spec, opts } = c;
  const { first, last } = historyDates(opts.now, spec.weeks, member.timeZone);
  const dates: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) dates.push(d);
  const workdays = dates.filter((d) => pattern.workdays.includes(weekdayOf(d) as WorkPattern["workdays"][number]));

  const vacationBlocks = pattern.vacationBlocks ?? Math.max(1, Math.round(spec.weeks / 5));
  const blocked = pickBlocks(r.fork("vacation"), vacationBlocks, workdays.length);
  const vacation = new Set(workdays.filter((_, i) => blocked.has(i)));

  const midnightCount = pattern.midnightEntries ?? Math.max(1, Math.round(spec.weeks / 4));
  const midnightDays = new Set(
    r
      .fork("midnight")
      .shuffle(workdays.filter((d) => !vacation.has(d) && d !== last))
      .slice(0, midnightCount),
  );
  return { dates, workdays, vacation, midnightDays, last, today: addDays(last, 1) };
}

type MemberPlan = {
  member: MemberSpec;
  userId: string;
  pattern: WorkPattern;
  pool: readonly ProjectSpec[];
  calendar: Calendar;
  nowMs: number;
};

function zoneOn(member: MemberSpec, date: string, today: string): string {
  const ago = daysBetween(date, today);
  const travel = member.travel?.find((t) => ago <= t.startDaysAgo && ago > t.startDaysAgo - t.days);
  return travel?.timeZone ?? member.timeZone;
}

function slotTimes(r: Rng, timerShare: number, where: { date: string; zone: string }, slot: Slot): { startMs: number; endMs: number } {
  const timer = r.chance(timerShare);
  const startSec = timer ? r.int(0, 59) : 0;
  const endSec = timer ? r.int(0, 59) : 0;
  return {
    startMs: zonedInstant(where.date, slot.startMin, where.zone) + startSec * 1000,
    endMs: zonedInstant(where.date, slot.endMin, where.zone) - endSec * 1000,
  };
}

function draftsForDay(plan: MemberPlan, date: string, r: Rng): Draft[] {
  const { member, pattern, pool, calendar } = plan;
  const isWorkday = calendar.workdays.includes(date);
  const offDay = !isWorkday && pattern.alwaysWorkLastDay === true && date === calendar.last;
  if (!(isWorkday || offDay) || calendar.vacation.has(date)) return [];

  const day = r.fork(`day:${date}`);
  const where = { date, zone: zoneOn(member, date, calendar.today) };
  const focusSize = day.int(1, Math.min(3, Math.max(1, pool.length)));
  const focus = pool.length === 0 ? [] : pickDistinct(day, pool, focusSize, (p) => p.weight ?? 1);

  return layoutDay(day, pattern, { offDay, midnight: calendar.midnightDays.has(date) }).flatMap((slot) => {
    const { startMs, endMs } = slotTimes(day, pattern.timerShare, where, slot);
    return endMs <= startMs || endMs > plan.nowMs ? [] : [{ userId: plan.userId, startMs, endMs, focus, pool }];
  });
}

function draftsForMember(member: MemberSpec, userId: string, c: MemberContext): Draft[] {
  const r = c.rng.fork(`member:${member.key}`);
  const pattern: WorkPattern = { ...DEFAULT_PATTERN, ...member.pattern };
  const pool = member.projectKeys ? c.spec.projects.filter((p) => member.projectKeys?.includes(p.key)) : c.spec.projects;
  const calendar = memberCalendar(member, pattern, c, r);
  const plan: MemberPlan = { member, userId, pattern, pool, calendar, nowMs: c.opts.now.getTime() };
  return calendar.dates.flatMap((date) => draftsForDay(plan, date, r));
}

function pickDistinct<T>(r: Rng, items: readonly T[], count: number, weight: (item: T) => number): T[] {
  const left = [...items];
  const out: T[] = [];
  while (out.length < count && left.length > 0) {
    const item = r.weighted(left, weight);
    out.push(item);
    left.splice(left.indexOf(item), 1);
  }
  return out;
}

/** Picks exactly `round(share * ids.length)` of the given indices, at random. */
function pickShare(r: Rng, indices: readonly number[], share: number): Set<number> {
  return new Set(r.shuffle(indices).slice(0, Math.round(share * indices.length)));
}

type Structure = {
  workspaceId: string;
  createdAt: Date;
  users: UserRow[];
  members: MemberRow[];
  clients: ClientRow[];
  projects: ProjectRow[];
  tags: TagRow[];
  projectRow: ReadonlyMap<string, ProjectRow>;
};

function buildStructure(spec: WorkspaceSpec, ids: Rng, rows: Rng, now: Date): Structure {
  const history = historyDates(now, spec.weeks, "UTC");
  const createdAt = new Date(zonedInstant(addDays(history.first, -14), 9 * 60, "UTC"));

  const workspaceId = ids.uuid();
  const users: UserRow[] = spec.members.map((m) => ({
    id: ids.hex(32),
    name: m.name,
    email: m.email,
    timezone: m.timeZone,
    createdAt,
    hasLogin: m.hasLogin ?? true,
  }));
  const members: MemberRow[] = spec.members.map((m, i) => ({ workspaceId, userId: users[i].id, role: m.role, createdAt }));
  const clients: ClientRow[] = spec.clients.map((c) => ({ id: rows.uuid(), workspaceId, name: c.name, createdAt }));
  const clientId = new Map(spec.clients.map((c, i) => [c.key, clients[i].id]));
  const projects: ProjectRow[] = spec.projects.map((p) => ({
    id: rows.uuid(),
    workspaceId,
    clientId: p.clientKey === null ? null : (clientId.get(p.clientKey) ?? null),
    name: p.name,
    color: p.color,
    billableByDefault: p.billableByDefault,
    createdAt,
  }));
  const projectRow = new Map(spec.projects.map((p, i) => [p.key, projects[i]]));
  const tags: TagRow[] = spec.tags.map((t) => ({ id: rows.uuid(), workspaceId, name: t.name, createdAt }));
  return { workspaceId, createdAt, users, members, clients, projects, tags, projectRow };
}

type Assignment = { projectOf: Map<number, ProjectSpec>; flipped: Set<number>; tagged: Set<number> };

/** Spreads projects, tags and billable flags so the shares hold exactly, not just on average. */
function assign(drafts: readonly Draft[], spec: WorkspaceSpec, pick: Rng): Assignment {
  const eligible = drafts.flatMap((d, i) => (d.pool.length > 0 ? [i] : []));
  const noProject = pickShare(pick.fork("no-project"), eligible, 1 - (spec.projectShare ?? 0.85));
  const projectOf = new Map<number, ProjectSpec>();
  drafts.forEach((d, i) => {
    if (d.pool.length === 0 || noProject.has(i)) return;
    const from = d.focus.length > 0 && pick.chance(0.8) ? d.focus : d.pool;
    projectOf.set(i, pick.weighted(from, (p) => p.weight ?? 1));
  });
  const flipped = pickShare(pick.fork("billable"), [...projectOf.keys()], spec.billableExceptionShare ?? 0.1);
  const all = drafts.map((_, i) => i);
  const tagged = spec.tags.length > 0 ? pickShare(pick.fork("tagged"), all, spec.taggedShare ?? 0.6) : new Set<number>();
  return { projectOf, flipped, tagged };
}

function entryDescription(pick: Rng, options: readonly string[], previous: string | undefined): string {
  let description = pick.pick(options);
  for (let tries = 0; tries < 3 && description === previous && options.length > 1; tries++) {
    description = pick.pick(options);
  }
  return description;
}

type EntryParts = { id: string; workspaceId: string; description: string; projectId: string | null; billable: boolean };

function entryRow(d: Draft, parts: EntryParts): EntryRow {
  const endedAt = new Date(d.endMs);
  return {
    ...parts,
    userId: d.userId,
    startedAt: new Date(d.startMs),
    endedAt,
    durationSeconds: Math.round((d.endMs - d.startMs) / 1000),
    createdBy: d.userId,
    createdAt: endedAt,
    updatedAt: endedAt,
  };
}

type BuildContext = { spec: WorkspaceSpec; structure: Structure; assignment: Assignment; pick: Rng; rows: Rng };

function buildEntries(drafts: readonly Draft[], c: BuildContext): { entries: EntryRow[]; entryTags: EntryTagRow[] } {
  const { spec, structure, assignment, pick } = c;
  const entries: EntryRow[] = [];
  const entryTags: EntryTagRow[] = [];
  const lastDescription = new Map<string, string>();
  const tagPick = pick.fork("tags");
  const generic = spec.genericDescriptions ?? DEFAULT_GENERIC_DESCRIPTIONS;
  drafts.forEach((d, i) => {
    const project = assignment.projectOf.get(i);
    const description = entryDescription(pick, project ? project.descriptions : generic, lastDescription.get(d.userId));
    lastDescription.set(d.userId, description);
    const id = c.rows.uuid();
    entries.push(
      entryRow(d, {
        id,
        workspaceId: structure.workspaceId,
        description,
        projectId: project ? (structure.projectRow.get(project.key)?.id ?? null) : null,
        billable: project ? project.billableByDefault !== assignment.flipped.has(i) : false,
      }),
    );
    if (assignment.tagged.has(i)) entryTags.push(...tagLinks(tagPick, spec, structure, id));
  });
  return { entries, entryTags };
}

function tagLinks(tagPick: Rng, spec: WorkspaceSpec, structure: Structure, entryId: string): EntryTagRow[] {
  const count = spec.tags.length > 1 && tagPick.chance(0.3) ? 2 : 1;
  return pickDistinct(tagPick, spec.tags, count, (t) => t.weight ?? 1).map((tag) => ({
    workspaceId: structure.workspaceId,
    entryId,
    tagId: structure.tags[spec.tags.indexOf(tag)].id,
  }));
}

/** The workspace's rates, then each person's, then each project's. Uses no random stream, so no other row changes. */
function buildRates(spec: WorkspaceSpec, structure: Structure, now: Date): RateRow[] {
  const { workspaceId, createdAt, users } = structure;
  const owner = spec.members.findIndex((m) => m.role === "owner");
  const zone = spec.members[owner].timeZone;
  const { last } = historyDates(now, spec.weeks, zone);
  const startOf = (weeksAgo: number | undefined) => (weeksAgo === undefined ? BEGINNING : new Date(zonedInstant(addDays(last, -7 * weeksAgo), 0, zone)));
  const rows = (rates: readonly RateSpec[] | undefined, projectId: string | null, userId: string | null): RateRow[] =>
    (rates ?? []).map((r) => ({ workspaceId, projectId, userId, currency: "USD", rateMinor: r.minor, effectiveFrom: startOf(r.weeksAgo), createdBy: users[owner].id, createdAt }));
  return [
    ...rows(spec.rates, null, null),
    ...spec.members.flatMap((m, i) => rows(m.rates, null, users[i].id)),
    ...spec.projects.flatMap((p, i) => rows(p.rates, structure.projects[i].id, null)),
  ];
}

export function generateWorkspace(spec: WorkspaceSpec, opts: GenerateOptions): GeneratedWorkspace {
  const problems = validateWorkspaceSpec(spec);
  if (problems.length > 0) throw new Error(`Invalid workspace spec:\n- ${problems.join("\n- ")}`);

  const rng = createRng(`${opts.seed}|${spec.key}`);
  const ids = rng.fork("ids");
  const rows = createRng(`${opts.seed}|${spec.key}|${opts.rowIdSeed ?? ""}`).fork("rows");
  const structure = buildStructure(spec, ids, rows, opts.now);

  const drafts = spec.members
    .flatMap((m, i) => draftsForMember(m, structure.users[i].id, { spec, opts, rng }))
    .sort((a, b) => a.startMs - b.startMs || (a.userId < b.userId ? -1 : 1));

  const pick = rng.fork("assign");
  const assignment = assign(drafts, spec, pick);
  const { entries, entryTags } = buildEntries(drafts, { spec, structure, assignment, pick, rows });

  const { workspaceId, createdAt, users, members, clients, projects, tags } = structure;
  return {
    key: spec.key,
    workspace: { id: workspaceId, name: spec.name, createdAt },
    users,
    members,
    clients,
    projects,
    tags,
    entries,
    entryTags,
    rates: buildRates(spec, structure, opts.now),
  };
}

export function generateWorkspaces(specs: readonly WorkspaceSpec[], opts: GenerateOptions): GeneratedWorkspace[] {
  const problems = validateSeedSpecs(specs);
  if (problems.length > 0) throw new Error(`Invalid seed specs:\n- ${problems.join("\n- ")}`);
  return specs.map((s) => generateWorkspace(s, opts));
}

// ---------------------------------------------------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------------------------------------------------

export type SeedSummary = {
  workspaces: number;
  users: number;
  members: number;
  clients: number;
  projects: number;
  tags: number;
  entries: number;
  entryTags: number;
  totalHours: number;
};

/** Row counts per table and total tracked hours, for the `db:seed` printout. */
export function summarize(generated: readonly GeneratedWorkspace[]): SeedSummary {
  const sum = (f: (g: GeneratedWorkspace) => number) => generated.reduce((s, g) => s + f(g), 0);
  const seconds = sum((g) => g.entries.reduce((s, e) => s + e.durationSeconds, 0));
  return {
    workspaces: generated.length,
    users: sum((g) => g.users.length),
    members: sum((g) => g.members.length),
    clients: sum((g) => g.clients.length),
    projects: sum((g) => g.projects.length),
    tags: sum((g) => g.tags.length),
    entries: sum((g) => g.entries.length),
    entryTags: sum((g) => g.entryTags.length),
    totalHours: Math.round((seconds / 3600) * 10) / 10,
  };
}
