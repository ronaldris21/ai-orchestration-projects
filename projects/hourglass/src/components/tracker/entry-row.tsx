"use client";

import { Play } from "lucide-react";
import { memo, useState } from "react";
import { Button } from "@/components/ui/button";
import { type Concerns, editEntryDuration, formatDuration, type TimeEdit } from "@/lib/time";
import { MAX_DESCRIPTION_LENGTH } from "@/lib/text";
import { cn } from "@/lib/utils";
import { EntryConfirm } from "./entry-confirm";
import { timeRange } from "./entry-labels";
import { EntryMenu } from "./entry-menu";
import { EntryTimeEditor } from "./entry-time-editor";
import { InlineEdit } from "./inline-edit";
import { applyPick, type PickChange } from "./picker-options";
import type { ProjectOption, ProjectRef, TagRef } from "./picker-types";
import { ProjectPicker } from "./project-picker";
import { TagPicker } from "./tag-picker";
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


/** The change that saves a new start and end: the row shows them and the length follows at once. */
function timesChange({ startAt, endAt }: Extract<TimeEdit, { ok: true }>): RowChange {
  return {
    view: { startedAt: startAt, endedAt: endAt, durationSeconds: Math.round((endAt.getTime() - startAt.getTime()) / 1000) },
    server: { startAt: startAt.toISOString(), endAt: endAt.toISOString() },
  };
}

export function BillableMark({ billable, onToggle }: { billable: boolean; onToggle: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="Billable"
      aria-pressed={billable}
      title={billable ? "Billable" : "Non-billable"}
      onClick={onToggle}
      className={cn("font-medium", billable ? "bg-accent text-primary" : "text-muted-foreground")}
    >
      $
    </Button>
  );
}

/** The question a row asks when the server wants a yes before saving an overlap: what the yes button says, and how to resend the write with the yes. */
type Ask = { concerns: Concerns; label: string; retry: () => Promise<void> };

/** The row's question state: `askAbout(label, run)(false)` runs a write; when the server asks, the question shows until it is answered or dropped. */
function useAsk() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [asking, setAsking] = useState(false);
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
  const change = (c: RowChange) => void actions.change(entry, c);
  const pick = (c: PickChange) => {
    const picked = applyPick(entry, c, false);
    if (picked) change({ view: picked.state, server: picked.patch });
  };
  const toggleBillable = () => change({ view: { billable: !entry.billable }, server: { billable: !entry.billable } });
  const saveDuration = (text: string): string | null => {
    const edit = editEntryDuration(entry, text);
    if (!edit.ok) return edit.error;
    void askAbout("Save anyway", (confirmed) => actions.change(entry, timesChange(edit), confirmed))(false);
    return null;
  };
  return { error, setError, ask, setAsk, asking, askAbout, change, pick, toggleBillable, saveDuration };
}

type Editing = ReturnType<typeof useEntryEditing>;

export function DescriptionField({ entry, editing, className, inputClassName }: { entry: EntryView; editing: Editing; className: string; inputClassName: string }) {
  return (
    <InlineEdit
      label="Edit description"
      value={entry.description}
      maxLength={MAX_DESCRIPTION_LENGTH}
      onError={editing.setError}
      commit={(text) => {
        editing.change({ view: { description: text.trim() }, server: { description: text } });
        return null;
      }}
      className={className}
      inputClassName={inputClassName}
    >
      {entry.description || <span className="text-muted-foreground">(no description)</span>}
    </InlineEdit>
  );
}

export function TimesField({ entry, timeZone, actions, below }: { entry: EntryView; timeZone: string; actions: RowActions; below?: React.ReactNode }) {
  const range = timeRange(entry.startedAt, entry.endedAt, timeZone);
  return (
    <EntryTimeEditor entry={entry} timeZone={timeZone} onSave={(edit, confirmed) => actions.change(entry, timesChange(edit), confirmed)}>
      <span className="text-muted-foreground tabular-nums @[560px]:text-right">
        {range.text}
        {range.extraDays > 0 && <sup className="ml-0.5 text-xs font-medium text-primary">+{range.extraDays}</sup>}
        {below}
      </span>
    </EntryTimeEditor>
  );
}

export function DurationField({ entry, editing }: { entry: EntryView; editing: Editing }) {
  return (
    <InlineEdit
      label="Edit duration"
      value={formatDuration(entry.durationSeconds, "full")}
      commit={editing.saveDuration}
      onError={editing.setError}
      className="justify-self-end text-right font-semibold tabular-nums"
      inputClassName="w-24 text-right tabular-nums"
    >
      <span data-testid="entry-duration">{formatDuration(entry.durationSeconds, "full")}</span>
    </InlineEdit>
  );
}

/** What an edit has to say under its row: the overlap question, or why it was refused. */
export function EntryNotices({ editing, timeZone }: { editing: Editing; timeZone: string }) {
  const { ask, setAsk, asking, error } = editing;
  return (
    <>
      {ask && (
        <div className="col-span-full">
          <EntryConfirm concerns={ask.concerns} timeZone={timeZone} disabled={asking} confirmLabel={ask.label} backLabel="Cancel" onFix={() => setAsk(null)} onConfirm={() => void ask.retry()} />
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
  const { pick, askAbout } = editing;

  return (
    <li
      data-testid="entry-row"
      className={cn(
        "grid min-h-11 grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-4 py-2 text-sm transition-colors duration-(--duration-fast) hover:bg-accent/50 @[560px]:gap-x-3",
        showActions ? "@[560px]:grid-cols-[minmax(0,1fr)_2rem_11rem_5.5rem_4rem]" : "@[560px]:grid-cols-[minmax(0,1fr)_2rem_11rem_5.5rem]",
      )}
    >
      <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 @[560px]:col-span-1">
        <DescriptionField entry={entry} editing={editing} className="min-w-32 flex-1 truncate text-left @[1080px]:min-w-48" inputClassName="min-w-32 flex-1" />
        <div className="flex w-full min-w-0 flex-wrap items-center gap-1 @[900px]:w-auto @[900px]:flex-nowrap">
          <div className="max-w-full min-w-0 @[900px]:w-60 @[1080px]:w-66">
            <ProjectPicker variant="row" value={entry.project} onChange={(project: ProjectOption | null) => pick({ project })} />
          </div>
          <div className="max-w-full min-w-0 @[900px]:w-40">
            <TagPicker variant="row" value={entry.tags} onChange={(tags) => pick({ tags })} />
          </div>
        </div>
      </div>
      <BillableMark billable={entry.billable} onToggle={editing.toggleBillable} />
      <TimesField entry={entry} timeZone={timeZone} actions={actions} />
      <DurationField entry={entry} editing={editing} />
      {showActions && (
        <RowButtons onContinue={() => actions.resume(entry)} onDuplicate={() => void askAbout("Duplicate anyway", (confirmed) => actions.duplicate(entry, confirmed))(false)} onDelete={() => actions.remove(entry)} />
      )}
      <EntryNotices editing={editing} timeZone={timeZone} />
    </li>
  );
});
