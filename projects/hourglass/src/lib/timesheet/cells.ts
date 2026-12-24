/**
 * The rules of one timesheet cell (CLK-28): what a typed value does to the entries in it, where a new entry starts and
 * where the keyboard goes. Pure: the grid runs them to answer at once, and the server runs them again on what it reads.
 */
import { fromZonedTime } from "date-fns-tz";
import type { Formatter } from "@/lib/format";
import { localDate, parseDuration, sumDurations, type Span } from "@/lib/time";

/** A finished entry counted in a cell. */
export type CellEntry = { id: string; seconds: number };

export type CellPlan =
  | { kind: "none" }
  | { kind: "create"; seconds: number }
  | { kind: "update"; id: string; seconds: number }
  | { kind: "delete"; id: string }
  | { kind: "refuse"; message: string }
  | { kind: "invalid"; message: string };

/** The longest text a cell takes. */
export const MAX_CELL_TEXT = 40;

export const cellSeconds = (entries: readonly CellEntry[]): number => sumDurations(entries.map((e) => e.seconds));

/** How the user reads a duration (their formatter), so a cell reads like the tracker and the reports. */
export type CellFormat = Pick<Formatter, "duration">;

/** What a cell reads: nothing without entries, else the total. */
export const cellText = (entries: readonly CellEntry[], { duration }: CellFormat): string => (entries.length ? duration(cellSeconds(entries)) : "");

/** An empty value (or zero) clears the cell. A value that reads the same as the cell changes nothing. */
export function planCellEdit(entries: readonly CellEntry[], typed: string, format: CellFormat): CellPlan {
  const parsed = typed.trim() === "" ? ({ ok: true, seconds: 0 } as const) : parseDuration(typed);
  if (!parsed.ok) return { kind: "invalid", message: parsed.message };
  const { seconds } = parsed;
  const [first, ...more] = entries;
  if (seconds > 0 && format.duration(seconds) === cellText(entries, format)) return { kind: "none" };
  if (!first) return seconds > 0 ? { kind: "create", seconds } : { kind: "none" };
  if (more.length === 0) return seconds > 0 ? { kind: "update", id: first.id, seconds } : { kind: "delete", id: first.id };
  const extra = seconds - cellSeconds(entries);
  return extra > 0 ? { kind: "create", seconds: extra } : { kind: "refuse", message: `This day has ${entries.length} entries, so edit them in the tracker.` };
}

/**
 * Where a new entry of `date` starts: 09:00 local, or where the latest of that day's entries ends when that is later.
 * When that is already another day, 09:00 again: the write then asks about the overlap, and the entry stays in its cell.
 */
export function placeStart(date: string, others: readonly Span[], timeZone: string): Date {
  const nine = fromZonedTime(`${date}T09:00:00`, timeZone);
  const latest = new Date(Math.max(nine.getTime(), ...others.map((o) => o.endedAt.getTime())));
  return localDate(latest, timeZone) === date ? latest : nine;
}

export type CellPosition = { row: number; col: number };

const STEPS: Partial<Record<string, CellPosition>> = {
  ArrowUp: { row: -1, col: 0 },
  ArrowDown: { row: 1, col: 0 },
  Enter: { row: 1, col: 0 },
  ArrowLeft: { row: 0, col: -1 },
  ArrowRight: { row: 0, col: 1 },
};

/**
 * The cell a key moves to, or null when the key stays here. Left and Right move only from the matching edge of the text,
 * so the caret still moves inside a value being typed. Tab is left to the browser.
 */
export function moveCell(key: string, at: CellPosition, size: { rows: number; cols: number }, caret: { atStart: boolean; atEnd: boolean }): CellPosition | null {
  const step = STEPS[key];
  if (!step || (key === "ArrowLeft" && !caret.atStart) || (key === "ArrowRight" && !caret.atEnd)) return null;
  const row = at.row + step.row;
  const col = at.col + step.col;
  return row >= 0 && row < size.rows && col >= 0 && col < size.cols ? { row, col } : null;
}
