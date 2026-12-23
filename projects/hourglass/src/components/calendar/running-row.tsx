"use client";

import { useRef, useState } from "react";
import { BillableMark, EntryFields } from "@/components/tracker/entry-fields";
import { StartEditor } from "@/components/tracker/start-editor";
import { Button } from "@/components/ui/button";
import { runningRange } from "./calendar-edits";
import type { CalendarEntry } from "./types";
import type { RunningActions } from "./use-running-actions";

type Props = { entry: CalendarEntry; timeZone: string; now: Date; serverNow: () => number; actions: RunningActions };

/** The running timer as an entry row: the same fields as a finished one, and a start that can change. It has no end yet. */
export function RunningRow({ entry, timeZone, now, serverNow, actions }: Props) {
  const [editing, setEditing] = useState(false);
  const startButton = useRef<HTMLButtonElement>(null);
  const change = (c: Parameters<RunningActions["change"]>[1]) => void actions.change(entry, c);
  const close = () => {
    setEditing(false);
    startButton.current?.focus();
  };

  return (
    <ul className="@container rounded-lg border bg-card">
      <li data-testid="entry-row" className="grid min-h-11 grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-4 py-2 text-sm @[560px]:grid-cols-[minmax(0,1fr)_2rem_11rem] @[560px]:gap-x-3">
        <EntryFields entry={entry} onChange={change} />
        <BillableMark billable={entry.billable} onToggle={() => change({ view: { billable: !entry.billable }, server: { billable: !entry.billable } })} />
        <Button
          ref={startButton}
          type="button"
          variant="ghost"
          size="sm"
          title="Edit start time"
          aria-expanded={editing}
          onClick={() => setEditing((v) => !v)}
          className="col-span-2 justify-self-start font-normal text-muted-foreground tabular-nums @[560px]:col-span-1 @[560px]:justify-self-end"
        >
          {runningRange(entry.startedAt, now, timeZone)}
        </Button>
        {editing && (
          // Escape here closes the start editor or its question, not the dialog around them.
          // The dialog is narrower than the tracker's popover on a phone, so the question's buttons may wrap here.
          <div className="col-span-full [&_[role=group]>div]:flex-wrap" onKeyDown={(e) => e.key === "Escape" && e.stopPropagation()}>
            <StartEditor
              startedAt={entry.startedAt.getTime()}
              timeZone={timeZone}
              serverNow={serverNow}
              onSave={(startedAt, confirmed) => actions.saveStart(entry.id, startedAt, confirmed)}
              onClose={close}
              className="static mt-0 ml-auto w-full max-w-80 shadow-none"
            />
          </div>
        )}
      </li>
    </ul>
  );
}
