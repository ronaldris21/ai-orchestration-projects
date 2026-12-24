import { addDays } from "@/lib/time";
import { reportFilterQuery, type ReportFilterState } from "./filters";

export const GROUPS = ["project", "client", "user", "tag"] as const;
export const SUB_GROUPS = ["project", "client", "user", "tag", "description"] as const;
export type Group = (typeof GROUPS)[number];
export type SubGroup = (typeof SUB_GROUPS)[number];

/** `from` and `to` are inclusive civil dates ("YYYY-MM-DD") in the viewer's time zone. */
export type SummaryParams = { from: string; to: string; group: Group; sub: SubGroup | null; filters?: ReportFilterState };
export type DateRange = Pick<SummaryParams, "from" | "to">;

type RawParams = Record<string, string | string[] | undefined>;

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

export function isCivilDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  return year >= MIN_YEAR && year <= MAX_YEAR && addDays(value, 0) === value;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const pick = <T extends string>(allowed: readonly T[], value: string | undefined): T | null => allowed.find((a) => a === value) ?? null;

const MAX_PAGE = 999_999;

/** The detailed report's page from the URL. Anything but a whole number from 1 is page 1. */
export function parsePage(value: string | string[] | undefined): number {
  const text = first(value) ?? "";
  const page = /^\d{1,6}$/.test(text) ? Number(text) : 0;
  return page >= 1 && page <= MAX_PAGE ? page : 1;
}

/** The report's state from the page's search params. Anything invalid falls back to a default instead of failing. */
export function parseSummaryParams(raw: RawParams, defaults: DateRange): SummaryParams {
  const from = first(raw.from);
  const to = first(raw.to);
  const validRange = from !== undefined && to !== undefined && isCivilDate(from) && isCivilDate(to) && from <= to;
  const group = pick(GROUPS, first(raw.group)) ?? "project";
  const sub = pick(SUB_GROUPS, first(raw.sub));
  return { ...(validRange ? { from, to } : defaults), group, sub: sub === group ? null : sub };
}

export function serializeSummaryParams({ from, to, group, sub, filters }: SummaryParams): string {
  const query = new URLSearchParams({ from, to, group });
  if (sub) query.set("sub", sub);
  const filtered = filters ? reportFilterQuery(filters) : "";
  return filtered ? `${query}&${filtered}` : query.toString();
}
