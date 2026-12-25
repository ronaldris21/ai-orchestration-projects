"use client";

import { Play } from "lucide-react";
import { memo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import { type Concerns, editEntryDuration, type EntrySpan, type MovedTimes } from "@/lib/time";
import { cn } from "@/lib/utils";
import { EntryConfirm } from "./entry-confirm";
import { BillableMark, DescriptionField, EntryFields, fieldEdits } from "./entry-fields";
import { EntryMenu } from "./entry-menu";
import { EntryTimeEditor } from "./entry-time-editor";
import { InlineEdit } from "./inline-edit";
import { useRowHold } from "./row-hold";
import type { ProjectRef, TagRef } from "./picker-types";
import type { RowActions, RowChange } from "./use-entry-actions";

export type EntryView = {
  id: string;
  description: string;
  billable: boolean;
  startedAt: Date;
  endedAt: Date;
  durationSeconds: number;
  project: ProjectRef | null;
  tags: TagRef[];
};


export { BillableMark, DescriptionField };

/** The change that saves a new start, end or both: only a time that is given is sent. The row shows the pair and its length at once. */
function timesChange(entry: EntrySpan, { startAt, endAt }: MovedTimes): RowChange {
  const startedAt = startAt ?? entry.startedAt;
  const endedAt = endAt ?? entry.endedAt;
  return {
    view: { startedAt, endedAt, durationSeconds: Math.round((endedAt.getTime() - startedAt.getTime()) / 1000) },
    server: { startAt: startAt?.toISOString(), endAt: endAt?.toISOString() },
  };
}

/** The question a row asks when the server wants a yes before saving an overlap: what the yes button says, and how to resend the write with the yes. */
type Ask = { concerns: Concerns; label: string; retry: () => Promise<void> };

/** The row's question state: `askAbout(label, run)(false)` runs a write; when the server asks, the question shows until it is answered or dropped. */
function useAsk() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [asking, setAsking] = useState(false);
  useRowHold(asking || ask !== null); // the answer to a save still on its way belongs to this row too
  const askAbout = (label: string, run: (confirmed: boolean) => Promise<Concerns | null>) => {
    const attempt = async (confirmed: boolean) => {
      setAsking(true);
      const concerns = await run(confirmed);
      setAsking(false);
      setAsk(concerns && { concerns, label, retry: () => attempt(true) });
    };
    return attempt;
  };
  return { ask, setAsk, asking, askAbout };
}

/** Continue and the ⋮ menu (Duplicate, Delete). */
function RowButtons({ onContinue, onDuplicate, onDelete }: { onContinue: () => void; onDuplicate: () => void; onDelete: () => void }) {
  return (
    <div className="col-start-3 row-start-1 flex justify-end @[560px]:col-start-auto @[560px]:row-start-auto">
      <Button type="button" variant="ghost" size="icon" aria-label="Continue" title="Continue this entry" onClick={onContinue} className="text-muted-foreground">
        <Play />
      </Button>
      <EntryMenu onDuplicate={onDuplicate} onDelete={onDelete} />
    </div>
  );
}

/** The editing state every surface that edits an entry in place shares: its changes, its refusals and the overlap question. */
export function useEntryEditing(entry: EntryView, actions: RowActions) {
  const [error, setError] = useState<string | null>(null);
  const { ask, setAsk, asking, askAbout } = useAsk();
  const fields = fieldEdits(entry, (c) => void actions.change(entry, c));
  const saveDuration = (text: string): string | null => {
    const edit = editEntryDuration(entry, text);
    if (!edit.ok) return edit.error;
    void askAbout("Save anyway", (confirmed) => actions.change(entry, { ...timesChange(entry, edit), typed: text }, confirmed))(false);
    return null;
  };
  return { error, setError, ask, setAsk, asking, askAbout, ...fields, saveDuration };
}

type Editing = ReturnType<typeof useEntryEditing>;

export function TimesField({ entry, timeZone, actions, below }: { entry: EntryView; timeZone: string; actions: RowActions; below?: React.ReactNode }) {
  const range = useFormat().timeRange(entry.startedAt, entry.endedAt);
  return (
    <EntryTimeEditor entry={entry} timeZone={timeZone} onSave={(times, confirmed, onRefused) => actions.change(entry, timesChange(entry, times), confirmed, onRefused)}>
      <span className="text-muted-foreground tabular-nums @[560px]:text-right">
        {range.text}
        {range.extraDays > 0 && <sup className="ml-0.5 text-xs font-medium text-primary">+{range.extraDays}</sup>}
        {below}
      </span>
    </EntryTimeEditor>
  );
}

export function DurationField({ entry, editing }: { entry: EntryView; editing: Editing }) {
  const fmt = useFormat();
  return (
    <InlineEdit
      label="Edit duration"
      value={fmt.durationExact(entry.durationSeconds)}
      commit={editing.saveDuration}
      onError={editing.setError}
      className="justify-self-end text-right font-semibold tabular-nums"
      inputClassName="w-24 text-right tabular-nums"
    >
      <span data-testid="entry-duration">{fmt.duration(entry.durationSeconds)}</span>
    </InlineEdit>
  );
}

/** What an edit has to say under its row: the overlap question, or why it was refused. */
export function EntryNotices({ editing }: { editing: Editing }) {
  const { ask, setAsk, asking, error } = editing;
  return (
    <>
      {ask && (
        <div className="col-span-full">
          <EntryConfirm concerns={ask.concerns} disabled={asking} confirmLabel={ask.label} backLabel="Cancel" onFix={() => setAsk(null)} onConfirm={() => void ask.retry()} />
        </div>
      )}
      {error && (
        <p role="alert" className="col-span-full text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  );
}

type Props = {
  entry: EntryView;
  timeZone: string;
  actions: RowActions;
  /** Continue and the ⋮ menu. A surface that has its own Delete (the calendar dialog) turns them off. */
  showActions?: boolean;
};

export const EntryRow = memo(function EntryRow({ entry, timeZone, actions, showActions = true }: Props) {
  const editing = useEntryEditing(entry, actions);
  const { askAbout } = editing;

  return (
    <li
      data-testid="entry-row"
      className={cn(
        "grid min-h-11 grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-4 py-2 text-sm transition-colors duration-(--duration-fast) hover:bg-accent/50 @[560px]:gap-x-3",
        showActions ? "@[560px]:grid-cols-[minmax(0,1fr)_2rem_11rem_5.5rem_4rem]" : "@[560px]:grid-cols-[minmax(0,1fr)_2rem_11rem_5.5rem]",
      )}
    >
      <EntryFields entry={entry} editing={editing} />
      <BillableMark billable={entry.billable} onToggle={editing.toggleBillable} />
      <TimesField entry={entry} timeZone={timeZone} actions={actions} />
      <DurationField entry={entry} editing={editing} />
      {showActions && (
        <RowButtons onContinue={() => actions.resume(entry)} onDuplicate={() => void askAbout("Duplicate anyway", (confirmed) => actions.duplicate(entry, confirmed))(false)} onDelete={() => actions.remove(entry)} />
      )}
      <EntryNotices editing={editing} />
    </li>
  );
});
