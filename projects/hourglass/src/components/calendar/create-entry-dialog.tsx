"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BarPickers } from "@/components/tracker/bar-pickers";
import { BillableToggle } from "@/components/tracker/billable-toggle";
import { createManualEntry, type Created, type NewManualEntry } from "@/components/tracker/create-manual-entry";
import { EntryConfirm } from "@/components/tracker/entry-confirm";
import { usePickState } from "@/components/tracker/use-pick-state";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DiscardQuestion, useDraftGuard, useTypedDraft, type DraftGuard } from "@/components/ui/discard-question";
import { FormError, Input, Label } from "@/components/ui/input";
import {
  editManualField,
  endDayOffset,
  formatClock,
  manualEntryRange,
  planManualSubmit,
  startsInFuture,
  type Concerns,
  type ManualField,
  type ManualFields,
} from "@/lib/time";

/** A new entry about to be typed: its day, and the minute clicked (null when it came from the day's + button). */
export type Draft = { date: string; minute: number | null };

type Props = {
  draft: Draft | null;
  timeZone: string;
  /** Names the draft it is done with, so that a late answer can't close another one. */
  onClose: (draft: Draft) => void;
  /** Gets the refusal of an entry whose dialog was closed before the answer came. */
  onRefused: (text: string) => void;
};

/** `slow` once the server has taken SLOW_SAVE_MS without an answer. */
type Saving = "waiting" | "slow" | null;

type FormProps = Omit<Props, "draft" | "onClose"> & { draft: Draft; guard: DraftGuard; saving: Saving; onSaving: (saving: Saving) => void; onClose: () => void };

/** How long a save holds the dialog: a server that never answers must not keep it for good. */
const SLOW_SAVE_MS = 10_000;

const DEFAULT_START = 9 * 60;
const DEFAULT_MINUTES = 60;

function draftFields({ minute, date }: Draft, timeZone: string): ManualFields {
  const start = minute ?? DEFAULT_START;
  const end = formatClock(Math.min(start + DEFAULT_MINUTES, 1439));
  return editManualField({ start: formatClock(start), end, duration: "" }, "end", end, { date, timeZone });
}

function isInFuture(fields: ManualFields, date: string, timeZone: string): boolean {
  const range = manualEntryRange(fields, date, timeZone);
  return range.ok && startsInFuture(range.startAt, new Date());
}

/**
 * Saves the entry. The server asks about a future start and about an overlap; when the form has already said that the
 * start is in the future and there is no overlap, that question is answered here.
 */
async function saveEntry(entry: NewManualEntry, saidFuture: boolean): Promise<Created> {
  const r = await createManualEntry(entry);
  return "concerns" in r && saidFuture && !r.concerns.overlap ? createManualEntry({ ...entry, confirmed: true }) : r;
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

type FooterProps = {
  pending: Pending | null;
  saving: Saving;
  asking: boolean;
  onBack: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onKeep: () => void;
  onDiscard: () => void;
};

/** The form's buttons, or the question that stands in their place. A save under way can't be discarded from here. */
function Footer({ pending, saving, asking, onBack, onConfirm, onCancel, onKeep, onDiscard }: FooterProps) {
  if (asking && saving !== "waiting") return <DiscardQuestion onKeep={onKeep} onDiscard={onDiscard} />;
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

function useDraftForm({ draft, timeZone, guard, saving, onSaving, onClose, onRefused }: FormProps) {
  const router = useRouter();
  const [initial] = useState(() => draftFields(draft, timeZone));
  const [fields, setFields] = useState(initial);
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
  const future = isInFuture(fields, date, timeZone);
  const { project, tags, billable } = picks.picked;
  const timesChanged = fields.start !== initial.start || fields.end !== initial.end || fields.duration !== initial.duration;
  useTypedDraft(guard, description !== "" || date !== draft.date || timesChanged || project !== null || tags.length > 0 || billable);

  const submit = async (answered: Pending["kind"] | null) => {
    if (saving) return;
    guard.keep();
    const plan = planManualSubmit({ fields, edited, date, timeZone, overnightConfirmed: answered !== null });
    if (plan.kind === "error") return setError(plan.error);
    setError(null);
    if (plan.kind === "confirm-overnight") return setPending({ kind: "overnight" });
    onSaving("waiting");
    const slow = setTimeout(() => onSaving("slow"), SLOW_SAVE_MS);
    const r = await saveEntry({ description: description.trim(), billable, project, tags, startAt: plan.startAt, endAt: plan.endAt, confirmed: answered === "concerns" }, future);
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
    future,
    submit,
    back: () => setPending(null),
    setDescription,
    setDate: (value: string) => {
      changed();
      setDate(value);
      setFields((prev) => editManualField(prev, edited, prev[edited], { date: value, timeZone }));
    },
    edit: (field: ManualField) => (value: string) => {
      changed();
      setEdited(field);
      setFields((prev) => editManualField(prev, field, value, { date, timeZone }));
    },
  };
}

/** When the discard question goes, the focus goes back to the field last used, unless the form already has it. */
function useBackToDraft(asking: boolean) {
  const formRef = useRef<HTMLFormElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const wasAsking = useRef(false);
  useEffect(() => {
    if (wasAsking.current && !asking && !formRef.current?.contains(document.activeElement)) (fieldRef.current ?? formRef.current?.querySelector("input"))?.focus();
    wasAsking.current = asking;
  }, [asking]);
  const onFocus = (e: React.FocusEvent) => {
    // A picker's search box sits in a portal, and React hands its focus to the form too.
    if (e.target instanceof HTMLInputElement && e.currentTarget.contains(e.target)) fieldRef.current = e.target;
  };
  return { ref: formRef, onFocus };
}

function DraftForm(props: FormProps) {
  const form = useDraftForm(props);
  const back = useBackToDraft(props.guard.asking);
  const offset = endDayOffset(form.fields);
  return (
    <form
      {...back}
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
      <Footer
        pending={form.pending}
        saving={props.saving}
        asking={props.guard.asking}
        onBack={form.back}
        onConfirm={() => void form.submit(form.pending?.kind ?? null)}
        onCancel={props.guard.leave}
        onKeep={props.guard.keep}
        onDiscard={props.onClose}
      />
    </form>
  );
}

/**
 * A click on empty time (or a day's +) opens this: the fields of a manual entry, prefilled with that moment. Like the
 * confirm dialog it stays open while it saves, so that a refusal has a place to show and nothing typed is lost; but only
 * for SLOW_SAVE_MS. Closing it over something typed or changed asks first.
 */
export function CreateEntryDialog({ draft, onClose, ...props }: Props) {
  // Which draft is being saved: a late answer to a closed one must not unlock the next.
  const [save, setSave] = useState<{ draft: Draft; saving: Saving } | null>(null);
  const saving = save && save.draft === draft ? save.saving : null;
  const setSaving = (of: Draft) => (next: Saving) => setSave((now) => (next === "waiting" || now?.draft === of ? { draft: of, saving: next } : now));
  const close = () => draft && onClose(draft);
  const guard = useDraftGuard(draft !== null, close);
  return (
    <Dialog open={draft !== null} onOpenChange={(open, details) => saving !== "waiting" && guard.onOpenChange(open, details)}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" aria-busy={saving !== null || undefined}>
        <DialogTitle>Add entry</DialogTitle>
        {draft && <DraftForm draft={draft} guard={guard} saving={saving} onSaving={setSaving(draft)} onClose={close} {...props} />}
      </DialogContent>
    </Dialog>
  );
}
