/**
 * A week of entries as the timesheet grid (CLK-28): one row per project, one cell per day. Pure. An entry belongs to the
 * day it starts in the user's zone, as in the tracker and the reports, so the totals agree with theirs.
 */
import { localDate, sumDurations } from "@/lib/time";
import { cellSeconds, type CellEntry } from "./cells";

export type SheetProject = { id: string | null; name: string; color: string | null; clientName: string | null };
export type SheetRow = { project: SheetProject; cells: CellEntry[][] };
/** What the grid needs of a stored entry. A running timer has no duration yet. */
export type SheetEntry = { id: string; startedAt: Date; durationSeconds: number | null; project: SheetProject | null };

export const NO_PROJECT: SheetProject = { id: null, name: "No project", color: null, clientName: null };
export const rowKey = (project: SheetProject): string => project.id ?? "none";

const byName = ({ project: a }: SheetRow, { project: b }: SheetRow): number =>
  Number(a.id === null) - Number(b.id === null) || a.name.localeCompare(b.name) || rowKey(a).localeCompare(rowKey(b));

const emptyCells = (days: number): CellEntry[][] => Array.from({ length: days }, () => []);

/** The timesheet's URL: a week (this one when left out) of a teammate (the caller's own when `memberId` is empty). */
export function timesheetHref(week?: string, memberId?: string): string {
  const query = new URLSearchParams({ ...(week ? { week } : {}), ...(memberId ? { member: memberId } : {}) }).toString();
  return query ? `/timesheet?${query}` : "/timesheet";
}

/** The rows of the projects tracked to in `dates`, by name, "No project" last. A running timer gets its row but counts nothing. */
export function buildSheet(entries: readonly SheetEntry[], dates: readonly string[], timeZone: string): SheetRow[] {
  const rows = new Map<string, SheetRow>();
  for (const entry of [...entries].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())) {
    const day = dates.indexOf(localDate(entry.startedAt, timeZone));
    if (day < 0) continue;
    const { id, name, color, clientName } = entry.project ?? NO_PROJECT;
    const key = rowKey({ id, name, color, clientName });
    const row = rows.get(key) ?? { project: { id, name, color, clientName }, cells: emptyCells(dates.length) };
    rows.set(key, row);
    if (entry.durationSeconds !== null) row.cells[day]!.push({ id: entry.id, seconds: entry.durationSeconds });
  }
  return [...rows.values()].sort(byName);
}

/**
 * The rows on screen: the ones already there (also added or emptied ones) keep their place, and rows new to the week
 * follow them. So a row never jumps or vanishes under the user's cursor.
 */
export function gridRows(kept: readonly SheetProject[], rows: readonly SheetRow[], days: number): SheetRow[] {
  const byKey = new Map(rows.map((r) => [rowKey(r.project), r]));
  const known = kept.map((project) => byKey.get(rowKey(project)) ?? { project, cells: emptyCells(days) });
  const keys = new Set(kept.map(rowKey));
  return [...known, ...rows.filter((r) => !keys.has(rowKey(r.project)))];
}

/** Exact seconds per row, per day and in all. */
export function sheetTotals(cells: readonly CellEntry[][][], days = 7): { rows: number[]; columns: number[]; grand: number } {
  const rows = cells.map((row) => sumDurations(row.map(cellSeconds)));
  const columns = Array.from({ length: days }, (_, day) => sumDurations(cells.map((row) => cellSeconds(row[day] ?? []))));
  return { rows, columns, grand: sumDurations(rows) };
}
