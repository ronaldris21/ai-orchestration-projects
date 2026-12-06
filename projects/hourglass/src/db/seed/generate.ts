/**
 * Deterministic generator of realistic workspace history. Pure: no DB, no clock, no host time zone.
 *
 *   generateWorkspace(spec, { seed, now })  →  plain rows for users, members, clients, projects, tags, entries, entry tags
 *
 * Realism rules (CLK-17): entries sit on workdays around 9:00–18:00 in each member's own time zone, 3–8 a day with a
 * lunch gap, and never overlap for one user; ~85% have a project, ~60% have one or two tags, billable follows the
 * project default with ~10% exceptions; descriptions come from a per-project list; a few entries cross midnight and a
 * few workdays are missing (vacation). The shares are met exactly (rounded), not just on average.
 */
import { createRng, type Rng } from "./rng";
import { addDays, assertTimeZone, daysBetween, localDate, weekdayOf, zonedInstant } from "./tz";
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
  TagRow,
  UserRow,
  WorkPattern,
  WorkspaceSpec,
} from "./types";

export const DEFAULT_PATTERN: WorkPattern = {
  workdays: [1, 2, 3, 4, 5],
  startHour: 9,
  endHour: 18,
  lunchHour: 12.25,
  entriesPerDay: [3, 8],
  fill: [0.7, 0.95],
  timerShare: 0.4,
};

export const DEFAULT_GENERIC_DESCRIPTIONS: readonly string[] = [
  "Email and admin",
  "Planning",
  "Team sync",
  "Internal meeting",
  "Research",
  "Inbox cleanup",
];

const MIN_ENTRY_MINUTES = 10;
const MAX_SPEC_DAY_ENTRIES = 8;
const LAST_PROTECTED_WORKDAYS = 3;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COLOR = /^#[0-9a-f]{6}$/;

// ---------------------------------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------------------------------

/** Every problem with a spec, as readable strings. Empty = valid. */
export function validateWorkspaceSpec(spec: WorkspaceSpec): string[] {
  const errors: string[] = [];
  const at = `workspace "${spec.key}"`;
  const err = (msg: string) => errors.push(`${at}: ${msg}`);
  const dup = (label: string, values: string[]) => {
    const seen = new Set<string>();
    for (const v of values) {
      if (seen.has(v)) err(`duplicate ${label} "${v}"`);
      seen.add(v);
    }
  };
  const zoneOk = (zone: string, where: string) => {
    try {
      assertTimeZone(zone);
    } catch {
      err(`${where}: unknown time zone "${zone}"`);
    }
  };

  if (!SLUG.test(spec.key)) err("key must be a lowercase slug");
  if (spec.name.trim() === "") err("name is empty");
  if (!Number.isInteger(spec.weeks) || spec.weeks < 0 || spec.weeks > 104) err("weeks must be an integer 0–104");
  for (const [label, v] of [
    ["projectShare", spec.projectShare],
    ["taggedShare", spec.taggedShare],
    ["billableExceptionShare", spec.billableExceptionShare],
  ] as const) {
    if (v !== undefined && !(v >= 0 && v <= 1)) err(`${label} must be between 0 and 1`);
  }

  dup("member key", spec.members.map((m) => m.key));
  dup("member email", spec.members.map((m) => m.email.toLowerCase()));
  dup("client key", spec.clients.map((c) => c.key));
  dup("client name", spec.clients.map((c) => c.name.toLowerCase()));
  dup("project key", spec.projects.map((p) => p.key));
  dup("tag key", spec.tags.map((t) => t.key));
  dup("tag name", spec.tags.map((t) => t.name.toLowerCase()));
  dup("project name within a client", spec.projects.map((p) => `${p.clientKey ?? ""}\u0000${p.name.toLowerCase()}`));

  if (spec.members.length === 0) err("needs at least one member");
  if (spec.members.filter((m) => m.role === "owner").length !== 1) err("needs exactly one owner");

  const clientKeys = new Set(spec.clients.map((c) => c.key));
  const projectKeys = new Set(spec.projects.map((p) => p.key));
  for (const m of spec.members) {
    const w = `member "${m.key}"`;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.email)) err(`${w}: bad email`);
    zoneOk(m.timeZone, w);
    for (const k of m.projectKeys ?? []) if (!projectKeys.has(k)) err(`${w}: unknown project "${k}"`);
    for (const t of m.travel ?? []) {
      zoneOk(t.timeZone, `${w} travel`);
      if (!(t.days > 0) || t.startDaysAgo < 0) err(`${w}: bad travel window`);
    }
    const p = { ...DEFAULT_PATTERN, ...m.pattern };
    const [lo, hi] = p.entriesPerDay;
    if (!(lo >= 1 && hi <= MAX_SPEC_DAY_ENTRIES && lo <= hi)) err(`${w}: entriesPerDay must be within 1–${MAX_SPEC_DAY_ENTRIES}`);
    if (p.workdays.length === 0) err(`${w}: no workdays`);
    if (!(p.startHour < p.lunchHour && p.lunchHour < p.endHour && p.startHour >= 5 && p.endHour <= 21))
      err(`${w}: need 5 <= startHour < lunchHour < endHour <= 21`);
    if (!(p.fill[0] > 0 && p.fill[0] <= p.fill[1] && p.fill[1] <= 1)) err(`${w}: fill must satisfy 0 < min <= max <= 1`);
    if (p.evening && !(p.evening.startHour >= 19 && p.evening.startHour <= 21)) err(`${w}: evening must start between 19:00 and 21:00`);
  }
  for (const c of spec.clients) if (c.name.trim() === "") err(`client "${c.key}": empty name`);
  for (const p of spec.projects) {
    const w = `project "${p.key}"`;
    if (p.clientKey !== null && !clientKeys.has(p.clientKey)) err(`${w}: unknown client "${p.clientKey}"`);
    if (!COLOR.test(p.color)) err(`${w}: color must be lowercase #rrggbb`);
    if (p.descriptions.length === 0) err(`${w}: needs at least one description`);
    if ((p.weight ?? 1) <= 0) err(`${w}: weight must be positive`);
  }
  return errors;
}

/** Validates several workspaces together: adds the rules that span them (unique workspace keys and emails). */
export function validateSeedSpecs(specs: readonly WorkspaceSpec[]): string[] {
  const errors = specs.flatMap(validateWorkspaceSpec);
  const keys = new Set<string>();
  const emails = new Set<string>();
  for (const s of specs) {
    if (keys.has(s.key)) errors.push(`duplicate workspace key "${s.key}"`);
    keys.add(s.key);
    for (const m of s.members) {
      const e = m.email.toLowerCase();
      if (emails.has(e)) errors.push(`email "${m.email}" is used in more than one workspace spec`);
      emails.add(e);
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------------------------------------------------
// Day layout
// ---------------------------------------------------------------------------------------------------------------------

/** A slot in minutes after the local midnight of its day. `endMin` may exceed 1440 (crosses midnight). */
type Slot = { startMin: number; endMin: number };

const round5 = (n: number): number => Math.max(MIN_ENTRY_MINUTES, Math.round(n / 5) * 5);

/** Places up to `k` back-to-back entries inside [from, to), leaving some idle time (`fill` = tracked share). */
function fillSegment(r: Rng, from: number, to: number, k: number, fill: number): Slot[] {
  const length = to - from;
  const count = Math.max(1, Math.min(k, Math.floor(length / MIN_ENTRY_MINUTES)));
  const gaps = Array.from({ length: count - 1 }, () => r.int(0, 10));
  const gapTotal = gaps.reduce((a, b) => a + b, 0);
  const usable = Math.max(0, (length - gapTotal) * fill);
  const idle = Math.max(0, length - gapTotal - usable);
  const weights = Array.from({ length: count }, () => 0.5 + r.next());
  const weightSum = weights.reduce((a, b) => a + b, 0);
  let cursor = from + Math.floor(idle * r.next() * 0.5);
  const slots: Slot[] = [];
  for (let i = 0; i < count; i++) {
    const wanted = round5((usable * weights[i]) / weightSum);
    const end = Math.min(to, cursor + wanted);
    if (end - cursor < 5) break;
    slots.push({ startMin: cursor, endMin: end });
    cursor = end + (gaps[i] ?? 0);
  }
  return slots;
}

type DayKind = { offDay: boolean; midnight: boolean };

function layoutDay(r: Rng, base: WorkPattern, kind: DayKind): Slot[] {
  const p: WorkPattern = kind.offDay
    ? { ...base, startHour: 10, endHour: 15, lunchHour: 12.5, entriesPerDay: [3, 4], evening: undefined }
    : base;
  const [minN, maxN] = p.entriesPerDay;
  const eveningCount = !kind.midnight && p.evening && r.chance(p.evening.probability) ? r.int(1, 2) : 0;
  const extras = eveningCount + (kind.midnight ? 1 : 0);
  const total = r.int(minN, maxN);
  const mainN = Math.max(2, Math.min(total - extras, maxN - extras));

  const startMin = Math.round(p.startHour * 60) + r.int(-15, 30);
  const endMin = Math.round(p.endHour * 60) + r.int(-45, 45);
  const lunchStart = Math.round(p.lunchHour * 60) + r.int(-20, 30);
  const lunchEnd = lunchStart + r.int(30, 60);
  const morningLength = lunchStart - startMin;
  const afternoonLength = endMin - lunchEnd;
  const morningN = Math.max(1, Math.min(mainN - 1, Math.round((mainN * morningLength) / (morningLength + afternoonLength))));
  const fill = p.fill[0] + r.next() * (p.fill[1] - p.fill[0]);

  const slots = [
    ...fillSegment(r, startMin, lunchStart, morningN, fill),
    ...fillSegment(r, lunchEnd, endMin, mainN - morningN, fill),
  ];

  if (eveningCount > 0 && p.evening) {
    const from = Math.round(p.evening.startHour * 60) + r.int(0, 30);
    const minutes = r.int(p.evening.minutes[0], p.evening.minutes[1]);
    slots.push(...fillSegment(r, from, from + minutes + 10 * (eveningCount - 1), eveningCount, 1));
  }
  if (kind.midnight) {
    const from = r.int(22 * 60 + 15, 23 * 60 + 45);
    slots.push({ startMin: from, endMin: 24 * 60 + r.int(10, 120) });
  }
  return slots;
}

// ---------------------------------------------------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------------------------------------------------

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

function draftsForMember(member: MemberSpec, userId: string, spec: WorkspaceSpec, opts: GenerateOptions, rng: Rng): Draft[] {
  const r = rng.fork(`member:${member.key}`);
  const pattern: WorkPattern = { ...DEFAULT_PATTERN, ...member.pattern };
  const { first, last } = historyDates(opts.now, spec.weeks, member.timeZone);
  const today = addDays(last, 1);
  const pool = member.projectKeys ? spec.projects.filter((p) => member.projectKeys?.includes(p.key)) : spec.projects;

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

  const drafts: Draft[] = [];
  for (const date of dates) {
    const isWorkday = workdays.includes(date);
    const offDay = !isWorkday && pattern.alwaysWorkLastDay === true && date === last;
    if (!(isWorkday || offDay) || vacation.has(date)) continue;

    const day = r.fork(`day:${date}`);
    const travel = member.travel?.find((t) => {
      const ago = daysBetween(date, today);
      return ago <= t.startDaysAgo && ago > t.startDaysAgo - t.days;
    });
    const zone = travel?.timeZone ?? member.timeZone;
    const focusSize = day.int(1, Math.min(3, Math.max(1, pool.length)));
    const focus = pool.length === 0 ? [] : pickDistinct(day, pool, focusSize, (p) => p.weight ?? 1);

    for (const slot of layoutDay(day, pattern, { offDay, midnight: midnightDays.has(date) })) {
      const timer = day.chance(pattern.timerShare);
      const startSec = timer ? day.int(0, 59) : 0;
      const endSec = timer ? day.int(0, 59) : 0;
      const startMs = zonedInstant(date, slot.startMin, zone) + startSec * 1000;
      const endMs = zonedInstant(date, slot.endMin, zone) - endSec * 1000;
      if (endMs <= startMs || endMs > opts.now.getTime()) continue;
      drafts.push({ userId, startMs, endMs, focus, pool });
    }
  }
  return drafts;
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

export function generateWorkspace(spec: WorkspaceSpec, opts: GenerateOptions): GeneratedWorkspace {
  const problems = validateWorkspaceSpec(spec);
  if (problems.length > 0) throw new Error(`Invalid workspace spec:\n- ${problems.join("\n- ")}`);

  const rng = createRng(`${opts.seed}|${spec.key}`);
  const ids = rng.fork("ids");
  const history = historyDates(opts.now, spec.weeks, "UTC");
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
  const clients: ClientRow[] = spec.clients.map((c) => ({ id: ids.uuid(), workspaceId, name: c.name, createdAt }));
  const clientId = new Map(spec.clients.map((c, i) => [c.key, clients[i].id]));
  const projects: ProjectRow[] = spec.projects.map((p) => ({
    id: ids.uuid(),
    workspaceId,
    clientId: p.clientKey === null ? null : (clientId.get(p.clientKey) ?? null),
    name: p.name,
    color: p.color,
    billableByDefault: p.billableByDefault,
    createdAt,
  }));
  const projectRow = new Map(spec.projects.map((p, i) => [p.key, projects[i]]));
  const tags: TagRow[] = spec.tags.map((t) => ({ id: ids.uuid(), workspaceId, name: t.name, createdAt }));

  // 1. Lay out every member's days.
  const drafts = spec.members
    .flatMap((m, i) => draftsForMember(m, users[i].id, spec, opts, rng))
    .sort((a, b) => a.startMs - b.startMs || (a.userId < b.userId ? -1 : 1));

  // 2. Spread projects, tags and billable flags so the shares hold exactly, not just on average.
  const pick = rng.fork("assign");
  const eligible = drafts.flatMap((d, i) => (d.pool.length > 0 ? [i] : []));
  const noProject = pickShare(pick.fork("no-project"), eligible, 1 - (spec.projectShare ?? 0.85));
  const projectOf = new Map<number, ProjectSpec>();
  drafts.forEach((d, i) => {
    if (d.pool.length === 0 || noProject.has(i)) return;
    const from = d.focus.length > 0 && pick.chance(0.8) ? d.focus : d.pool;
    projectOf.set(i, pick.weighted(from, (p) => p.weight ?? 1));
  });

  const withProject = [...projectOf.keys()];
  const flipped = pickShare(pick.fork("billable"), withProject, spec.billableExceptionShare ?? 0.1);
  const tagged = tags.length > 0 ? pickShare(pick.fork("tagged"), drafts.map((_, i) => i), spec.taggedShare ?? 0.6) : new Set<number>();
  const tagPick = pick.fork("tags");
  const generic = spec.genericDescriptions ?? DEFAULT_GENERIC_DESCRIPTIONS;

  const entries: EntryRow[] = [];
  const entryTags: EntryTagRow[] = [];
  const lastDescription = new Map<string, string>();
  drafts.forEach((d, i) => {
    const project = projectOf.get(i);
    const options = project ? project.descriptions : generic;
    let description = pick.pick(options);
    for (let tries = 0; tries < 3 && description === lastDescription.get(d.userId) && options.length > 1; tries++) {
      description = pick.pick(options);
    }
    lastDescription.set(d.userId, description);

    const startedAt = new Date(d.startMs);
    const endedAt = new Date(d.endMs);
    const entryId = ids.uuid();
    entries.push({
      id: entryId,
      workspaceId,
      userId: d.userId,
      projectId: project ? (projectRow.get(project.key)?.id ?? null) : null,
      description,
      startedAt,
      endedAt,
      durationSeconds: Math.round((d.endMs - d.startMs) / 1000),
      billable: project ? project.billableByDefault !== flipped.has(i) : false,
      createdBy: d.userId,
      createdAt: endedAt,
      updatedAt: endedAt,
    });
    if (tagged.has(i)) {
      const count = spec.tags.length > 1 && tagPick.chance(0.3) ? 2 : 1;
      for (const tag of pickDistinct(tagPick, spec.tags, count, (t) => t.weight ?? 1)) {
        entryTags.push({ workspaceId, entryId, tagId: tags[spec.tags.indexOf(tag)].id });
      }
    }
  });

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
