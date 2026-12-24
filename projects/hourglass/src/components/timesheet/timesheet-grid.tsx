"use client";

import { formatInTimeZone } from "date-fns-tz";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { restoreEntryAction } from "@/app/(app)/tracker/entry-actions";
import { call } from "@/components/tracker/call-action";
import { EntryToasts, useEntryToasts } from "@/components/tracker/entry-toasts";
import { ProjectDot } from "@/components/tracker/project-dot";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDuration } from "@/lib/time";
import { moveCell, type CellPosition } from "@/lib/timesheet/cells";
import { gridRows, rowKey, sheetTotals, type SheetProject, type SheetRow } from "@/lib/timesheet/sheet";
import { cn } from "@/lib/utils";
import { AddRow } from "./add-row";
import { cellId, TimesheetCell } from "./timesheet-cell";

type Props = { dates: string[]; rows: SheetRow[]; timeZone: string };

const dayHeading = (date: string) => formatInTimeZone(new Date(`${date}T12:00:00Z`), "UTC", "EEE, MMM d");
const hours = (seconds: number) => formatDuration(seconds, "compact");
const rowName = ({ name, clientName }: SheetProject) => (clientName ? `${name} (${clientName})` : name);

/**
 * The first column stays put while the days scroll (a phone shows two of them). It is opaque so they pass behind it, in
 * the tint its row has, and the scroll padding below is its width, so a focused day is never left under it.
 */
const STICKY = "sticky left-0 z-10 px-4";
const TINTED = "bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))]";
const NARROW_SCROLL = "max-sm:[&_[data-slot=table-container]]:scroll-pl-40";

/** Which edge of the text the caret sits at; with all of it selected, both. */
const caretOf = ({ selectionStart, selectionEnd, value }: HTMLInputElement) => {
  const all = selectionStart === 0 && selectionEnd === value.length;
  return { atStart: all || selectionEnd === 0, atEnd: all || selectionStart === value.length };
};

/** Moves the focus between the cells of `grid` with the arrows and Enter; true when the key was used for that. */
function useCellKeys(size: { rows: number; cols: number }) {
  const grid = useRef<HTMLDivElement>(null);
  const focusCell = (at: CellPosition) => grid.current?.querySelector<HTMLInputElement>(`[data-cell="${cellId(at)}"]`)?.focus();
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>, at: CellPosition, leave: () => boolean): boolean => {
    // A modified arrow selects text or belongs to the browser.
    if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return false;
    const next = moveCell(e.key, at, size, caretOf(e.currentTarget));
    if (next && leave()) focusCell(next);
    return next !== null;
  };
  return { grid, onKey, focusCell };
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

/** The rows on screen, and `keep` to put a picked project among them: it answers with that row's place. */
function useRows(rows: SheetRow[], days: number) {
  const [kept, setKept] = useState<SheetProject[]>(() => rows.map((r) => r.project));
  const shown = gridRows(kept, rows, days);
  const keep = (project: SheetProject): number => {
    const keys = shown.map((r) => rowKey(r.project));
    const at = keys.indexOf(rowKey(project));
    if (at >= 0) return at;
    // Rendered at once, so the new row's cells are there to focus.
    flushSync(() => setKept([...shown.map((r) => r.project), project]));
    return keys.length;
  };
  return { shown, keep };
}

/** The week grid: a row per project, a cell per day, totals on the right and below. */
export function TimesheetGrid({ dates, rows, timeZone }: Props) {
  const { shown, keep } = useRows(rows, dates.length);
  const totals = sheetTotals(shown.map((r) => r.cells), dates.length);
  const { grid, onKey, focusCell } = useCellKeys({ rows: shown.length, cols: dates.length });
  const { toasts, dismiss, offerUndo } = useUndoToast();
  const add = (project: SheetProject) => focusCell({ row: keep(project), col: 0 });

  return (
    <>
      {shown.length === 0 && (
        <EmptyState
          bordered
          data-testid="timesheet-empty"
          title="No time this week"
          description="Add a row for a project, then type hours under each day."
          action={<AddRow variant="default" onAdd={add} />}
        />
      )}
      <div ref={grid} hidden={shown.length === 0} className={cn("overflow-hidden rounded-lg border bg-card shadow-xs", NARROW_SCROLL)}>
        <Table aria-label="Timesheet">
          <TableHeader>
            <TableRow>
              <TableHead className={cn(STICKY, TINTED, "sm:min-w-48")}>Project</TableHead>
              {dates.map((d) => (
                <TableHead key={d} className="w-28 text-center">
                  {dayHeading(d)}
                </TableHead>
              ))}
              <TableHead className="w-24 px-4 text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row, r) => (
              <TableRow key={rowKey(row.project)} data-testid="timesheet-row" className="group">
                <RowHeading project={row.project} />
                {dates.map((date, c) => (
                  <TableCell key={date} className="py-1.5">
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
                <TableCell data-testid="timesheet-row-total" className="px-4 py-1.5 text-right font-medium tabular-nums">
                  {hours(totals.rows[r]!)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableHead scope="row" className={cn(STICKY, TINTED)}>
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
      {shown.length > 0 && (
        <div>
          <AddRow onAdd={add} />
        </div>
      )}
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}

function RowHeading({ project }: { project: SheetProject }) {
  return (
    <th scope="row" className={cn(STICKY, "max-w-64 bg-card text-left font-normal group-hover:bg-[color-mix(in_srgb,var(--accent)_50%,var(--card))]")} title={rowName(project)}>
      <span className="flex min-w-0 items-center gap-2 max-sm:w-28">
        {project.color && <ProjectDot color={project.color} />}
        <span className="truncate font-medium">{project.name}</span>
        {/* The client gives way first: the project name is what tells the rows apart. */}
        {project.clientName && <span className="shrink-[100] truncate text-muted-foreground">· {project.clientName}</span>}
      </span>
    </th>
  );
}
