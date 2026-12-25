"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BarPickers } from "@/components/tracker/bar-pickers";
import { BillableToggle } from "@/components/tracker/billable-toggle";
import { createManualEntry, type Created } from "@/components/tracker/create-manual-entry";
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

type Props = {
  draft: Draft | null;
  entries: CalendarEntry[];
  timeZone: string;
  /** Names the draft it is done with, so that a late answer can't close another one. */
  onClose: (draft: Draft) => void;
  /** Gets the refusal of an entry whose dialog was closed before the answer came. */
  onRefused: (text: string) => void;
};

/** `slow` once the server has taken SLOW_SAVE_MS without an answer. */
type Saving = "waiting" | "slow" | null;

type FormProps = Omit<Props, "draft" | "onClose"> & { draft: Draft; saving: Saving; onSaving: (saving: Saving) => void; onClose: () => void };

/** How long a save holds the dialog: a server that never answers must not keep it for good. */
const SLOW_SAVE_MS = 10_000;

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

/** The text for a refusal, or for the server's question, that comes when its dialog is gone. */
function lateRefusal(description: string, r: Exclude<Created, { ok: true }>): string {
  const name = description ? `New entry "${description}"` : "New entry";
  return "concerns" in r ? `${name} wasn't saved: it overlaps another entry or starts in the future.` : `${name}: ${r.error}`;
}

type FooterProps = { pending: Pending | null; saving: Saving; onBack: () => void; onConfirm: () => void; onCancel: () => void };

function Footer({ pending, saving, onBack, onConfirm, onCancel }: FooterProps) {
  if (pending?.kind === "concerns") return <EntryConfirm plain concerns={pending.concerns} disabled={saving !== null} confirmLabel="Save anyway" onFix={onBack} onConfirm={onConfirm} />;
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
          <Button type="button" disabled={saving !== null} onClick={onConfirm}>
            Yes, it ends the next day
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="ghost" disabled={saving === "waiting"} onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" pending={saving !== null}>
        Save
      </Button>
    </div>
  );
}

function useDraftForm({ draft, entries, timeZone, saving, onSaving, onClose, onRefused }: FormProps) {
  const router = useRouter();
  const { durationExact } = useFormat();
  const [fields, setFields] = useState(() => draftFields(draft, durationExact));
  const [date, setDate] = useState(draft.date);
  const [description, setDescription] = useState("");
  const [edited, setEdited] = useState<ManualField>("start");
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picks = usePickState();
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = true;
    return () => void (onScreen.current = false);
  }, []);
  const check = preconfirmed(fields, date, timeZone, entries);

  const submit = async (answered: Pending["kind"] | null) => {
    if (saving) return;
    const plan = planManualSubmit({ fields, edited, date, timeZone, overnightConfirmed: answered !== null });
    if (plan.kind === "error") return setError(plan.error);
    setError(null);
    if (plan.kind === "confirm-overnight") return setPending({ kind: "overnight" });
    onSaving("waiting");
    const slow = setTimeout(() => onSaving("slow"), SLOW_SAVE_MS);
    const { billable, project, tags } = picks.picked;
    const r = await createManualEntry({ description: description.trim(), billable, project, tags, startAt: plan.startAt, endAt: plan.endAt, confirmed: answered === "concerns" || check.confirmed });
    clearTimeout(slow);
    onSaving(null);
    if (!r.ok && !onScreen.current) return onRefused(lateRefusal(description.trim(), r));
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

function DraftForm(props: FormProps) {
  const form = useDraftForm(props);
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
      {/* Always there, so that a screen reader reads the text when it comes. */}
      <p role="status" className="text-sm text-muted-foreground empty:sr-only">
        {props.saving === "slow" && "No answer yet. If you close this, the entry may still be saved."}
      </p>
      <Footer pending={form.pending} saving={props.saving} onBack={form.back} onConfirm={() => void form.submit(form.pending?.kind ?? null)} onCancel={props.onClose} />
    </form>
  );
}

/**
 * A click on empty time (or a day's +) opens this: the fields of a manual entry, prefilled with that moment. Like the
 * confirm dialog it stays open while it saves, so that a refusal has a place to show and nothing typed is lost; but only
 * for SLOW_SAVE_MS.
 */
export function CreateEntryDialog({ draft, onClose, ...props }: Props) {
  // Which draft is being saved: a late answer to a closed one must not unlock the next.
  const [save, setSave] = useState<{ draft: Draft; saving: Saving } | null>(null);
  const saving = save && save.draft === draft ? save.saving : null;
  const setSaving = (of: Draft) => (next: Saving) => setSave((now) => (next === "waiting" || now?.draft === of ? { draft: of, saving: next } : now));
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && draft && saving !== "waiting" && onClose(draft)}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" aria-busy={saving !== null || undefined}>
        <DialogTitle>Add entry</DialogTitle>
        {draft && <DraftForm draft={draft} saving={saving} onSaving={setSaving(draft)} onClose={() => onClose(draft)} {...props} />}
      </DialogContent>
    </Dialog>
  );
}
