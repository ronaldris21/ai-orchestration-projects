"use client";

import { useState } from "react";
import { BarPickers } from "@/components/tracker/bar-pickers";
import { BillableToggle } from "@/components/tracker/billable-toggle";
import { createManualEntry } from "@/components/tracker/create-manual-entry";
import { EntryConfirm } from "@/components/tracker/entry-confirm";
import { addedMessage } from "@/components/tracker/entry-labels";
import { OvernightConfirm } from "@/components/tracker/overnight-confirm";
import { usePickState } from "@/components/tracker/use-pick-state";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useFormat } from "@/lib/format/provider";
import { editManualField, formatClock, planManualSubmit, startsInFuture, type Concerns, type ManualField, type ManualFields } from "@/lib/time";
import type { NewSlot } from "./types";

type Props = {
  slot: NewSlot | null;
  now: Date;
  timeZone: string;
  onClose: () => void;
  /** Saved: the message to announce. */
  onSaved: (message: string) => void;
};

/** A new entry for the slot that was clicked. It saves through the tracker's manual-entry action, with the same questions. */
export function NewEntryDialog({ slot, onClose, ...rest }: Props) {
  return (
    <Dialog open={slot !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-lg">
        <DialogTitle>New entry</DialogTitle>
        {slot && <NewEntryForm slot={slot} onClose={onClose} {...rest} />}
      </DialogContent>
    </Dialog>
  );
}

type Pending = { kind: "overnight"; seconds: number } | { kind: "concerns"; concerns: Concerns } | { kind: "error"; error: string };

const initialFields = ({ start, end }: NewSlot): ManualFields => editManualField({ start: formatClock(start), end: "", duration: "" }, "end", formatClock(end));

/** The fields, their checks and the save. */
function useNewEntry({ slot, now, timeZone, onClose, onSaved }: Props & { slot: NewSlot }) {
  const [description, setDescription] = useState("");
  const picks = usePickState();
  const [fields, setFields] = useState(() => initialFields(slot));
  const [date, setDate] = useState(slot.date);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const fmt = useFormat();

  const edit = (field: ManualField) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setPending(null);
    setFields((prev) => editManualField(prev, field, e.target.value));
  };

  const draft = planManualSubmit({ fields, edited: "end", date, timeZone, overnightConfirmed: true });
  const future = draft.kind === "save" && startsInFuture(draft.startAt, now);

  const submit = async (overnightConfirmed: boolean, confirmed: boolean) => {
    if (saving) return;
    const plan = planManualSubmit({ fields, edited: "end", date, timeZone, overnightConfirmed });
    if (plan.kind === "error") return setPending({ kind: "error", error: plan.error });
    if (plan.kind === "confirm-overnight") return setPending({ kind: "overnight", seconds: plan.seconds });
    setPending(null);
    setSaving(true);
    const { project, tags, billable } = picks.picked;
    const entry = { description: description.trim(), billable, startAt: plan.startAt, endAt: plan.endAt, project, tags };
    let r = await createManualEntry({ ...entry, confirmed });
    // The button already said "future", so that alone is not asked a second time (CLK-184); an overlap still is.
    if ("concerns" in r && future && !r.concerns.overlap) r = await createManualEntry({ ...entry, confirmed: true });
    setSaving(false);
    if ("concerns" in r) return setPending({ kind: "concerns", concerns: r.concerns });
    if (!r.ok) return setPending({ kind: "error", error: r.error });
    onSaved(addedMessage(r.seconds, plan.startAt, new Date(), fmt));
    onClose();
  };

  return {
    description,
    setDescription,
    picks,
    fields,
    edit,
    date,
    setDate: (value: string) => {
      setPending(null);
      setDate(value);
    },
    saving,
    future,
    pending,
    dismiss: () => setPending(null),
    submit,
  };
}

function NewEntryForm(props: Props & { slot: NewSlot }) {
  const form = useNewEntry(props);
  const { picked, pick, toggleBillable } = form.picks;
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.submit(false, false);
      }}
    >
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Description
        <Input autoFocus value={form.description} placeholder="What did you work on?" onChange={(e) => form.setDescription(e.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <BarPickers project={picked.project} tags={picked.tags} onProject={(project) => pick({ project })} onTags={(tags) => pick({ tags })} />
        <BillableToggle billable={picked.billable} onToggle={toggleBillable} />
      </div>
      <TimeFields date={form.date} onDate={form.setDate} fields={form.fields} edit={form.edit} />
      {form.future && <p className="text-sm font-medium text-warning">This entry is in the future.</p>}
      <Questions form={form} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={props.onClose}>
          Cancel
        </Button>
        <Button type="submit" pending={form.saving}>
          {form.future ? "Save future entry" : "Save"}
        </Button>
      </div>
    </form>
  );
}

type FieldsProps = { date: string; onDate: (date: string) => void; fields: ManualFields; edit: (field: ManualField) => React.ChangeEventHandler<HTMLInputElement> };

function TimeFields({ date, onDate, fields, edit }: FieldsProps) {
  const fmt = useFormat();
  return (
    <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_5rem_5rem_auto]">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Date
        <Input type="date" value={date} onChange={(e) => onDate(e.target.value)} className="tabular-nums" />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Start
        <Input inputMode="numeric" autoComplete="off" value={fields.start} onChange={edit("start")} className="tabular-nums" />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        End
        <Input inputMode="numeric" autoComplete="off" value={fields.end} onChange={edit("end")} className="tabular-nums" />
      </label>
      <p className="flex h-9 items-center justify-end text-base font-semibold tabular-nums" data-testid="new-entry-duration">
        <span className="sr-only">Duration </span>
        {fields.duration || fmt.duration(0)}
      </p>
    </div>
  );
}

/** Why Save has not saved yet: a refused save, an end before the start, or an overlap or future start to agree to. */
function Questions({ form }: { form: ReturnType<typeof useNewEntry> }) {
  const { pending, saving, dismiss, submit } = form;
  if (!pending) return null;
  if (pending.kind === "error") {
    return (
      <p role="alert" className="text-sm font-medium text-destructive">
        {pending.error}
      </p>
    );
  }
  if (pending.kind === "overnight") {
    return (
      <div className="relative">
        <OvernightConfirm seconds={pending.seconds} disabled={saving} onFix={dismiss} onConfirm={() => void submit(true, false)} />
      </div>
    );
  }
  return <EntryConfirm confirmLabel="Add anyway" concerns={pending.concerns} disabled={saving} onFix={dismiss} onConfirm={() => void submit(true, true)} />;
}
