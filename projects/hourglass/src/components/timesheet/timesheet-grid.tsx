"use client";

import { formatInTimeZone } from "date-fns-tz";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { restoreEntryAction } from "@/app/(app)/tracker/entry-actions";
import { call } from "@/components/tracker/call-action";
import { EntryToasts, useEntryToasts } from "@/components/tracker/entry-toasts";
import { ProjectDot } from "@/components/tracker/project-dot";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDuration } from "@/lib/time";
import { moveCell, type CellPosition } from "@/lib/timesheet/cells";
import { gridRows, rowKey, sheetTotals, type SheetProject, type SheetRow } from "@/lib/timesheet/sheet";
import { AddRow } from "./add-row";
import { cellId, TimesheetCell } from "./timesheet-cell";

type Props = { dates: string[]; rows: SheetRow[]; timeZone: string };

const dayHeading = (date: string) => formatInTimeZone(new Date(`${date}T12:00:00Z`), "UTC", "EEE, MMM d");
const hours = (seconds: number) => formatDuration(seconds, "compact");
const rowName = ({ name, clientName }: SheetProject) => (clientName ? `${name} (${clientName})` : name);

/** Which edge of the text the caret sits at; with all of it selected, both. */
const caretOf = ({ selectionStart, selectionEnd, value }: HTMLInputElement) => {
  const all = selectionStart === 0 && selectionEnd === value.length;
  return { atStart: all || selectionEnd === 0, atEnd: all || selectionStart === value.length };
};

/** Moves the focus between the cells of `grid` with the arrows and Enter; true when the key was used for that. */
function useCellKeys(size: { rows: number; cols: number }) {
  const grid = useRef<HTMLDivElement>(null);
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>, at: CellPosition): boolean => {
    // A modified arrow selects text or belongs to the browser.
    if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return false;
    const next = moveCell(e.key, at, size, caretOf(e.currentTarget));
    if (next) grid.current?.querySelector<HTMLInputElement>(`[data-cell="${cellId(next)}"]`)?.focus();
    return next !== null;
  };
  return { grid, onKey };
}

/** Undo for a cleared cell, as in the tracker: the server restores what it kept. */
function useUndoToast() {
  const router = useRouter();
  const { toasts, push, dismiss } = useEntryToasts();
  const offerUndo = (undoToken: string) =>
    void push({
      kind: "info",
      text: "Time cleared.",
      undo: async () => {
        const r = await call(() => restoreEntryAction(undoToken));
        if (r.ok) router.refresh();
        else push({ kind: "error", text: r.error });
      },
    });
  return { toasts, dismiss, offerUndo };
}

/** The week grid: a row per project, a cell per day, totals on the right and below. */
export function TimesheetGrid({ dates, rows, timeZone }: Props) {
  const [kept, setKept] = useState<SheetProject[]>(() => rows.map((r) => r.project));
  const shown = gridRows(kept, rows, dates.length);
  const totals = sheetTotals(shown.map((r) => r.cells), dates.length);
  const { grid, onKey } = useCellKeys({ rows: shown.length, cols: dates.length });
  const { toasts, dismiss, offerUndo } = useUndoToast();
  const add = (project: SheetProject) => {
    const keys = shown.map((r) => rowKey(r.project));
    if (!keys.includes(rowKey(project))) setKept([...shown.map((r) => r.project), project]);
  };

  return (
    <>
      <div ref={grid} className="overflow-hidden rounded-lg border bg-card shadow-xs">
        <Table aria-label="Timesheet">
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-48 px-4">Project</TableHead>
              {dates.map((d) => (
                <TableHead key={d} className="w-28 text-center">
                  {dayHeading(d)}
                </TableHead>
              ))}
              <TableHead className="w-24 px-4 text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && (
              <TableRow>
                <TableCell colSpan={dates.length + 2} data-testid="timesheet-empty" className="h-24 text-center whitespace-normal text-muted-foreground">
                  No time tracked this week. Add a row to start typing hours.
                </TableCell>
              </TableRow>
            )}
            {shown.map((row, r) => (
              <TableRow key={rowKey(row.project)} data-testid="timesheet-row">
                <RowHeading project={row.project} />
                {dates.map((date, c) => (
                  <TableCell key={date}>
                    <TimesheetCell
                      date={date}
                      projectId={row.project.id}
                      entries={row.cells[c]!}
                      label={`${rowName(row.project)}, ${dayHeading(date)}`}
                      position={{ row: r, col: c }}
                      timeZone={timeZone}
                      onDeleted={offerUndo}
                      onKey={onKey}
                    />
                  </TableCell>
                ))}
                <TableCell data-testid="timesheet-row-total" className="px-4 text-right font-medium tabular-nums">
                  {hours(totals.rows[r]!)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableHead scope="row" className="px-4">
                Total
              </TableHead>
              {totals.columns.map((seconds, c) => (
                <TableCell key={dates[c]} data-testid="timesheet-day-total" className="text-center tabular-nums">
                  {hours(seconds)}
                </TableCell>
              ))}
              <TableCell data-testid="timesheet-total" className="px-4 text-right font-semibold tabular-nums">
                {hours(totals.grand)}
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      <div>
        <AddRow onAdd={add} />
      </div>
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}

function RowHeading({ project }: { project: SheetProject }) {
  return (
    <th scope="row" className="max-w-64 px-4 text-left font-normal" title={rowName(project)}>
      <span className="flex min-w-0 items-center gap-2">
        {project.color && <ProjectDot color={project.color} />}
        <span className="truncate font-medium">{project.name}</span>
        {project.clientName && <span className="truncate text-muted-foreground">· {project.clientName}</span>}
      </span>
    </th>
  );
}
