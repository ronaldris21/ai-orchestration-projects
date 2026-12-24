import { MAX_RATE_MINOR } from "@/lib/money";
import { DEFAULT_PATTERN } from "./pattern";
import { assertTimeZone } from "./tz";
import type { MemberSpec, ProjectSpec, RateSpec, WorkPattern, WorkspaceSpec } from "./types";

const MAX_SPEC_DAY_ENTRIES = 8;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COLOR = /^#[0-9a-f]{6}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

type Err = (message: string) => void;

function checkDuplicates(spec: WorkspaceSpec, err: Err): void {
  const dup = (label: string, values: string[]) => {
    const seen = new Set<string>();
    for (const v of values) {
      if (seen.has(v)) err(`duplicate ${label} "${v}"`);
      seen.add(v);
    }
  };
  dup("member key", spec.members.map((m) => m.key));
  dup("member email", spec.members.map((m) => m.email.toLowerCase()));
  dup("client key", spec.clients.map((c) => c.key));
  dup("client name", spec.clients.map((c) => c.name.toLowerCase()));
  dup("project key", spec.projects.map((p) => p.key));
  dup("tag key", spec.tags.map((t) => t.key));
  dup("tag name", spec.tags.map((t) => t.name.toLowerCase()));
  dup("project name within a client", spec.projects.map((p) => `${p.clientKey ?? ""}\u0000${p.name.toLowerCase()}`));
}

function checkShares(spec: WorkspaceSpec, err: Err): void {
  for (const [label, v] of [
    ["projectShare", spec.projectShare],
    ["taggedShare", spec.taggedShare],
    ["billableExceptionShare", spec.billableExceptionShare],
  ] as const) {
    if (v !== undefined && !(v >= 0 && v <= 1)) err(`${label} must be between 0 and 1`);
  }
}

const isRate = (minor: number | null): boolean => minor === null || (Number.isInteger(minor) && minor >= 0 && minor <= MAX_RATE_MINOR);

function checkRates(where: string, rates: readonly RateSpec[] | undefined, err: Err): void {
  const starts = new Set<number | undefined>();
  for (const { minor, weeksAgo } of rates ?? []) {
    if (!isRate(minor)) err(`${where}: rate must be null or a whole number from 0 to ${MAX_RATE_MINOR}`);
    if (weeksAgo !== undefined && !(Number.isInteger(weeksAgo) && weeksAgo >= 0)) err(`${where}: weeksAgo must be a whole number, 0 or more`);
    if (starts.has(weeksAgo)) err(`${where}: two rates have the same start`);
    starts.add(weeksAgo);
  }
}

function checkBasics(spec: WorkspaceSpec, err: Err): void {
  if (!SLUG.test(spec.key)) err("key must be a lowercase slug");
  if (spec.name.trim() === "") err("name is empty");
  if (!Number.isInteger(spec.weeks) || spec.weeks < 0 || spec.weeks > 104) err("weeks must be an integer 0–104");
  checkShares(spec, err);
  if (spec.members.length === 0) err("needs at least one member");
  if (spec.members.filter((m) => m.role === "owner").length !== 1) err("needs exactly one owner");
}

function zoneProblem(zone: string, where: string): string | null {
  try {
    assertTimeZone(zone);
    return null;
  } catch {
    return `${where}: unknown time zone "${zone}"`;
  }
}

function checkEvening(w: string, p: WorkPattern, err: Err): void {
  if (p.evening && !(p.evening.startHour >= 19 && p.evening.startHour <= 21)) err(`${w}: evening must start between 19:00 and 21:00`);
}

function checkHours(w: string, p: WorkPattern, err: Err): void {
  if (!(p.startHour < p.lunchHour && p.lunchHour < p.endHour && p.startHour >= 5 && p.endHour <= 21)) {
    err(`${w}: need 5 <= startHour < lunchHour < endHour <= 21`);
  }
  if (!(p.fill[0] > 0 && p.fill[0] <= p.fill[1] && p.fill[1] <= 1)) err(`${w}: fill must satisfy 0 < min <= max <= 1`);
  checkEvening(w, p, err);
}

function checkPattern(w: string, p: WorkPattern, err: Err): void {
  const [lo, hi] = p.entriesPerDay;
  if (!(lo >= 1 && hi <= MAX_SPEC_DAY_ENTRIES && lo <= hi)) err(`${w}: entriesPerDay must be within 1–${MAX_SPEC_DAY_ENTRIES}`);
  if (p.workdays.length === 0) err(`${w}: no workdays`);
  checkHours(w, p, err);
}

function checkTravel(m: MemberSpec, err: Err): void {
  for (const t of m.travel ?? []) {
    const travelZone = zoneProblem(t.timeZone, `member "${m.key}" travel`);
    if (travelZone) err(travelZone);
    if (!(t.days > 0) || t.startDaysAgo < 0) err(`member "${m.key}": bad travel window`);
  }
}

function checkMember(m: MemberSpec, projectKeys: ReadonlySet<string>, err: Err): void {
  const w = `member "${m.key}"`;
  if (!EMAIL.test(m.email)) err(`${w}: bad email`);
  const zone = zoneProblem(m.timeZone, w);
  if (zone) err(zone);
  for (const k of m.projectKeys ?? []) if (!projectKeys.has(k)) err(`${w}: unknown project "${k}"`);
  checkTravel(m, err);
  checkRates(w, m.rates, err);
  checkPattern(w, { ...DEFAULT_PATTERN, ...m.pattern }, err);
}

function checkProject(p: ProjectSpec, clientKeys: ReadonlySet<string>, err: Err): void {
  const w = `project "${p.key}"`;
  if (p.clientKey !== null && !clientKeys.has(p.clientKey)) err(`${w}: unknown client "${p.clientKey}"`);
  if (!COLOR.test(p.color)) err(`${w}: color must be lowercase #rrggbb`);
  if (p.descriptions.length === 0) err(`${w}: needs at least one description`);
  if ((p.weight ?? 1) <= 0) err(`${w}: weight must be positive`);
  checkRates(w, p.rates, err);
}

/** Every problem with a spec, as readable strings. Empty = valid. */
export function validateWorkspaceSpec(spec: WorkspaceSpec): string[] {
  const errors: string[] = [];
  const err: Err = (msg) => errors.push(`workspace "${spec.key}": ${msg}`);
  checkBasics(spec, err);
  checkDuplicates(spec, err);
  checkRates("workspace rates", spec.rates, err);
  const clientKeys = new Set(spec.clients.map((c) => c.key));
  const projectKeys = new Set(spec.projects.map((p) => p.key));
  for (const m of spec.members) checkMember(m, projectKeys, err);
  for (const c of spec.clients) if (c.name.trim() === "") err(`client "${c.key}": empty name`);
  for (const p of spec.projects) checkProject(p, clientKeys, err);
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
