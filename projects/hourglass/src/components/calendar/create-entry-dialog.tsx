"use client";

import { useRouter } from "next/navigation";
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
import {
  editManualField,
  endDayOffset,
  formatClock,
  manualEntryRange,
  planManualSubmit,
  spansOverlap,
  startsInFuture,
  type Concerns,
  type ManualField,
  type ManualFields,
} from "@/lib/time";
import type { CalendarEntry } from "./types";

/** A new entry about to be typed: its day, and the minute clicked (null when it came from the day's + button). */
export type Draft = { date: string; minute: number | null };

type Props = { draft: Draft | null; entries: CalendarEntry[]; timeZone: string; onClose: () => void };

const DEFAULT_START = 9 * 60;
const DEFAULT_MINUTES = 60;

function draftFields({ minute }: Draft, duration: (seconds: number) => string): ManualFields {
  const start = minute ?? DEFAULT_START;
  const end = Math.min(start + DEFAULT_MINUTES, 1439);
  return { start: formatClock(start), end: formatClock(end), duration: duration((end - start) * 60) };
}

/**
 * Whether Save may answer the server's question in advance. Only for a future start the form has already said so about,
 * and only when the entry overlaps none on screen: an overlap is always asked.
 */
function preconfirmed(fields: ManualFields, date: string, timeZone: string, entries: CalendarEntry[]): { future: boolean; confirmed: boolean } {
  const range = manualEntryRange(fields, date, timeZone);
  if (!range.ok) return { future: false, confirmed: false };
  const now = new Date();
  const future = startsInFuture(range.startAt, now);
  const span = { startedAt: range.startAt, endedAt: range.endAt };
  const overlaps = entries.some((e) => spansOverlap(span, { startedAt: e.startedAt, endedAt: e.endedAt ?? now }));
  return { future, confirmed: future && !overlaps };
}

/** What Save is waiting on: the overnight question or the overlap question. */
type Pending = { kind: "overnight" } | { kind: "concerns"; concerns: Concerns };

function TimeField({ id, label, value, onChange, className }: { id: string; label: string; value: string; onChange: (value: string) => void; className?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} inputMode="numeric" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} className={className} />
    </div>
  );
}

type FooterProps = { pending: Pending | null; saving: boolean; onBack: () => void; onConfirm: () => void; onCancel: () => void };

function Footer({ pending, saving, onBack, onConfirm, onCancel }: FooterProps) {
  if (pending?.kind === "concerns") return <EntryConfirm plain concerns={pending.concerns} disabled={saving} confirmLabel="Save anyway" onFix={onBack} onConfirm={onConfirm} />;
  if (pending?.kind === "overnight") {
    return (
      <div role="group" aria-label="Confirm overnight entry" className="flex flex-col gap-2">
        <p role="alert" className="text-sm font-medium text-destructive">
          End time is before start time
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" autoFocus onClick={onBack}>
            Fix the times
          </Button>
          <Button type="button" disabled={saving} onClick={onConfirm}>
            Yes, it ends the next day
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" pending={saving}>
        Save
      </Button>
    </div>
  );
}

function useDraftForm(draft: Draft, { entries, timeZone, onClose }: Omit<Props, "draft">) {
  const router = useRouter();
  const { durationExact } = useFormat();
  const [fields, setFields] = useState(() => draftFields(draft, durationExact));
  const [date, setDate] = useState(draft.date);
  const [description, setDescription] = useState("");
  const [edited, setEdited] = useState<ManualField>("start");
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const picks = usePickState();
  const check = preconfirmed(fields, date, timeZone, entries);

  const submit = async (answered: Pending["kind"] | null) => {
    if (saving) return;
    const plan = planManualSubmit({ fields, edited, date, timeZone, overnightConfirmed: answered !== null });
    if (plan.kind === "error") return setError(plan.error);
    setError(null);
    if (plan.kind === "confirm-overnight") return setPending({ kind: "overnight" });
    setSaving(true);
    const { billable, project, tags } = picks.picked;
    const r = await createManualEntry({ description: description.trim(), billable, project, tags, startAt: plan.startAt, endAt: plan.endAt, confirmed: answered === "concerns" || check.confirmed });
    setSaving(false);
    if ("concerns" in r) return setPending({ kind: "concerns", concerns: r.concerns });
    if (!r.ok) return setError(r.error);
    router.refresh();
    onClose();
  };
  const changed = () => {
    setPending(null);
    setError(null);
  };

  return {
    fields,
    date,
    description,
    pending,
    error,
    saving,
    picks,
    future: check.future,
    submit,
    back: () => setPending(null),
    setDescription,
    setDate: (value: string) => {
      changed();
      setDate(value);
    },
    edit: (field: ManualField) => (value: string) => {
      changed();
      setEdited(field);
      setFields((prev) => editManualField(prev, field, value));
    },
  };
}

function DraftForm({ draft, entries, timeZone, onClose }: Omit<Props, "draft"> & { draft: Draft }) {
  const form = useDraftForm(draft, { entries, timeZone, onClose });
  const offset = endDayOffset(form.fields);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.submit(null);
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="new-description">Description</Label>
        <Input id="new-description" autoFocus placeholder="What did you work on?" value={form.description} onChange={(e) => form.setDescription(e.target.value)} />
      </div>
      <div className="flex items-center gap-2">
        <BarPickers project={form.picks.picked.project} tags={form.picks.picked.tags} onProject={(project) => form.picks.pick({ project })} onTags={(tags) => form.picks.pick({ tags })} />
        <BillableToggle billable={form.picks.picked.billable} onToggle={form.picks.toggleBillable} />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div className="col-span-3 flex flex-col gap-1">
          <Label htmlFor="new-date">Date</Label>
          <Input id="new-date" type="date" value={form.date} onChange={(e) => form.setDate(e.target.value)} />
        </div>
        <TimeField id="new-start" label="Start" value={form.fields.start} onChange={form.edit("start")} className="tabular-nums" />
        <TimeField id="new-end" label={offset > 0 ? `End (+${offset} day)` : "End"} value={form.fields.end} onChange={form.edit("end")} className="tabular-nums" />
        <TimeField id="new-duration" label="Duration" value={form.fields.duration} onChange={form.edit("duration")} className="font-semibold tabular-nums" />
      </div>
      {form.future && !form.pending && <p className="text-sm text-warning">This entry starts in the future.</p>}
      <FormError message={form.error} />
      <Footer pending={form.pending} saving={form.saving} onBack={form.back} onConfirm={() => void form.submit(form.pending?.kind ?? null)} onCancel={onClose} />
    </form>
  );
}

/** A click on empty time (or a day's +) opens this: the fields of a manual entry, prefilled with that moment. */
export function CreateEntryDialog({ draft, ...props }: Props) {
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogTitle>Add entry</DialogTitle>
        {draft && <DraftForm draft={draft} {...props} />}
      </DialogContent>
    </Dialog>
  );
}
