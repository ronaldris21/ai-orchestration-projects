"use client";

import { useState } from "react";
import { BarPickers } from "@/components/tracker/bar-pickers";
import { BillableToggle } from "@/components/tracker/billable-toggle";
import { createManualEntry } from "@/components/tracker/create-manual-entry";
import { EntryConfirm } from "@/components/tracker/entry-confirm";
import { usePickState } from "@/components/tracker/use-pick-state";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FormError, Input, Label } from "@/components/ui/input";
import { useFormat } from "@/lib/format/provider";
import { editManualField, formatClock, manualEntryRange, planManualSubmit, startsInFuture, type Concerns, type ManualField, type ManualFields } from "@/lib/time";

export type Draft = { date: string; start: number; minutes: number };

type Props = { draft: Draft | null; timeZone: string; onClose: () => void; onSaved: () => void };

type Ask = { kind: "overnight"; seconds: number } | { kind: "concerns"; concerns: Concerns };

/** The fields, what Save does with them, and the question or error it came back with. */
function useNewEntry(draft: Draft, timeZone: string, onSaved: () => void) {
  const fmt = useFormat();
  const [description, setDescription] = useState("");
  const pick = usePickState();
  const [date, setDate] = useState(draft.date);
  const [fields, setFields] = useState<ManualFields>(() => ({ start: formatClock(draft.start), end: formatClock(draft.start + draft.minutes), duration: fmt.durationExact(draft.minutes * 60) }));
  // A prefilled slot counts as a length chosen on purpose, so one that ends at midnight isn't questioned.
  const [edited, setEdited] = useState<ManualField>("duration");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Parsed the way Save parses it, so a start typed as "9" is warned about too.
  const range = manualEntryRange(fields, date, timeZone);
  const future = range.ok && startsInFuture(range.startAt, new Date());

  const settle = () => {
    setAsk(null);
    setError(null);
  };

  const save = async (overnightConfirmed: boolean, confirmed: boolean): Promise<void> => {
    if (saving) return;
    const plan = planManualSubmit({ fields, edited, date, timeZone, overnightConfirmed });
    if (plan.kind === "error") return setError(plan.error);
    if (plan.kind === "confirm-overnight") return setAsk({ kind: "overnight", seconds: plan.seconds });
    settle();
    setSaving(true);
    const { picked } = pick;
    const entry = { description: description.trim(), billable: picked.billable, project: picked.project, tags: picked.tags, startAt: plan.startAt, endAt: plan.endAt };
    let r = await createManualEntry({ ...entry, confirmed });
    // "In the future" was said under the fields before Save was pressed; only an overlap still needs a question.
    if (future && "concerns" in r && !r.concerns.overlap) r = await createManualEntry({ ...entry, confirmed: true });
    setSaving(false);
    if ("concerns" in r) return setAsk({ kind: "concerns", concerns: r.concerns });
    if (!r.ok) return setError(r.error);
    onSaved();
  };

  return {
    description,
    setDescription,
    pick,
    date,
    setDate: (value: string) => {
      settle();
      setDate(value);
    },
    fields,
    edit: (field: ManualField) => (e: React.ChangeEvent<HTMLInputElement>) => {
      settle();
      setEdited(field);
      setFields((prev) => editManualField(prev, field, e.target.value));
    },
    ask,
    settle,
    error,
    saving,
    future,
    save,
  };
}

type Entry = ReturnType<typeof useNewEntry>;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Label className="flex min-w-0 flex-col gap-1">
      {label}
      {children}
    </Label>
  );
}

function Times({ entry }: { entry: Entry }) {
  const { fields, edit, date, setDate } = entry;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
      <Field label="Date">
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="tabular-nums" />
      </Field>
      <Field label="Start">
        <Input inputMode="numeric" autoComplete="off" value={fields.start} onChange={edit("start")} className="tabular-nums" />
      </Field>
      <Field label="End">
        <Input inputMode="numeric" autoComplete="off" value={fields.end} onChange={edit("end")} className="tabular-nums" />
      </Field>
      <Field label="Duration">
        <Input autoComplete="off" value={fields.duration} onChange={edit("duration")} className="tabular-nums" />
      </Field>
    </div>
  );
}

function Question({ entry }: { entry: Entry }) {
  const { ask, settle, save, saving } = entry;
  const fmt = useFormat();
  if (!ask) return null;
  if (ask.kind === "concerns") {
    return <EntryConfirm plain confirmLabel="Add anyway" concerns={ask.concerns} disabled={saving} onFix={settle} onConfirm={() => void save(true, true)} />;
  }
  return (
    <div role="group" aria-label="Confirm overnight entry" className="flex flex-wrap items-center justify-between gap-2">
      <p role="alert" className="text-sm">
        The end is before the start: this entry runs {fmt.duration(ask.seconds)} and ends the next day.
      </p>
      <Button type="button" variant="outline" disabled={saving} onClick={() => void save(true, false)}>
        Yes, it ends the next day
      </Button>
    </div>
  );
}

function NewEntryForm({ draft, timeZone, onClose, onSaved }: Props & { draft: Draft }) {
  const entry = useNewEntry(draft, timeZone, onSaved);
  const { picked, pick, toggleBillable } = entry.pick;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void entry.save(false, false);
      }}
    >
      <Field label="Description">
        <Input autoFocus value={entry.description} placeholder="What did you work on?" onChange={(e) => entry.setDescription(e.target.value)} />
      </Field>
      <div className="flex items-center justify-between gap-2">
        <BarPickers project={picked.project} tags={picked.tags} onProject={(project) => pick({ project })} onTags={(tags) => pick({ tags })} />
        <BillableToggle billable={picked.billable} onToggle={toggleBillable} />
      </div>
      <Times entry={entry} />
      {entry.future && (
        <p role="status" className="text-sm text-warning">
          This time is in the future.
        </p>
      )}
      <FormError message={entry.error} />
      <Question entry={entry} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" pending={entry.saving}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** A new past entry, prefilled with the slot that was clicked. */
export function NewEntryDialog(props: Props) {
  const { draft, onClose } = props;
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
        <DialogTitle>Add entry</DialogTitle>
        {draft && <NewEntryForm {...props} draft={draft} key={`${draft.date}:${draft.start}`} />}
      </DialogContent>
    </Dialog>
  );
}
