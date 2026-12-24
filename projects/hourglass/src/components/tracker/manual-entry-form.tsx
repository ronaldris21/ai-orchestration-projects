"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFormat } from "@/lib/format/provider";
import { editManualDraft, formatClock, manualDraftDayOffset, newManualDraft, parseClock, parseDuration, planManualDraft, type Concerns, type ManualEdit, type ManualFields } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BarPickers } from "./bar-pickers";
import { BillableToggle } from "./billable-toggle";
import { createManualEntry } from "./create-manual-entry";
import { EntryConfirm } from "./entry-confirm";
import { addedMessage } from "./entry-labels";
import { OvernightConfirm } from "./overnight-confirm";
import { usePickState } from "./use-pick-state";

type Notify = (kind: "error" | "info", text: string) => void;

const inputClass = "h-10 px-2 text-center tabular-nums";

/** What Add is waiting on: the overnight question (CLK-152) or the overlap and future question (CLK-184). */
type Pending = { kind: "overnight"; seconds: number } | { kind: "concerns"; concerns: Concerns };

/** The manual-mode row of the timer bar: description, billable, start, end, date, duration and Add. */
export function ManualEntryForm({ timeZone, notify }: { timeZone: string; notify: Notify }) {
  const [description, setDescription] = useState("");
  const { picked, pick, toggleBillable, reset } = usePickState();
  const fmt = useFormat();
  const [draft, setDraft] = useState(() => newManualDraft({ now: new Date(), timeZone }, fmt.durationExact(0)));
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const { fields, date } = draft;
  const offset = manualDraftDayOffset(draft, timeZone);

  const edit = (field: ManualEdit["field"]) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const { value } = e.target;
    const now = new Date();
    setPending(null);
    setDraft((prev) => editManualDraft(prev, { field, value }, { now, timeZone }));
  };
  const reformat = (format: (fields: ManualFields) => ManualFields) => () => setDraft((prev) => ({ ...prev, fields: format(prev.fields) }));

  const save = async (startAt: Date, endAt: Date, confirmed: boolean) => {
    setSaving(true);
    const r = await createManualEntry({ description: description.trim(), billable: picked.billable, startAt, endAt, project: picked.project, tags: picked.tags, confirmed });
    setSaving(false);
    if ("concerns" in r) return setPending({ kind: "concerns", concerns: r.concerns });
    if (!r.ok) return notify("error", r.error);
    setDescription("");
    reset();
    setDraft((prev) => newManualDraft({ now: new Date(), timeZone }, fmt.durationExact(0), prev.own.date ? prev.date : undefined));
    notify("info", addedMessage(r.seconds, startAt, new Date(), fmt));
  };

  const fixTimes = () => {
    setPending(null);
    endRef.current?.focus();
  };

  const submit = async (overnightConfirmed: boolean, confirmed = false) => {
    if (saving) return;
    const plan = planManualDraft(draft, { timeZone, overnightConfirmed });
    if (plan.kind === "error") return notify("error", plan.error);
    if (plan.kind === "confirm-overnight") return setPending({ kind: "overnight", seconds: plan.seconds });
    setPending(null);
    await save(plan.startAt, plan.endAt, confirmed);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
      aria-label="Add a past entry"
      className="contents"
    >
      <Input
        type="text"
        aria-label="Description"
        placeholder="What did you work on?"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        className="h-10 min-w-60 flex-1 basis-full @[980px]:w-auto @[980px]:basis-auto"
      />
      <BarPickers project={picked.project} tags={picked.tags} onProject={(project) => pick({ project })} onTags={(tags) => pick({ tags })} />
      <BillableToggle billable={picked.billable} onToggle={toggleBillable} />
      <div className="mx-1 hidden h-8 w-px bg-border @[980px]:block" />
      <ManualTimes fields={fields} offset={offset} edit={edit} tidy={(field) => reformat(tidyClock(field))} endRef={endRef} />
      <Input type="date" aria-label="Date" value={date} onChange={edit("date")} className={cn(inputClass, "w-36")} />
      <DurationField value={fields.duration} onChange={edit("duration")} onTidy={reformat((prev) => tidyDuration(prev, fmt.durationExact))} />
      <Button type="submit" size="lg" disabled={saving} className="flex-1 @[980px]:w-24 @[980px]:flex-none">
        Add
      </Button>
      {pending?.kind === "overnight" && <OvernightConfirm seconds={pending.seconds} disabled={saving} onFix={fixTimes} onConfirm={() => void submit(true)} />}
      {pending?.kind === "concerns" && <EntryConfirm floating confirmLabel="Add anyway" concerns={pending.concerns} disabled={saving} onFix={fixTimes} onConfirm={() => void submit(true, true)} />}
    </form>
  );
}

function tidyDuration(fields: ManualFields, text: (seconds: number) => string): ManualFields {
  const parsed = parseDuration(fields.duration);
  return parsed.ok ? { ...fields, duration: text(parsed.seconds) } : fields;
}

const tidyClock = (field: "start" | "end") => (fields: ManualFields) => {
  const minutes = parseClock(fields[field]);
  return minutes === null ? fields : { ...fields, [field]: formatClock(minutes) };
};

function DurationField({ value, onChange, onTidy }: { value: string; onChange: React.ChangeEventHandler<HTMLInputElement>; onTidy: () => void }) {
  return <Input aria-label="Duration" autoComplete="off" value={value} onChange={onChange} onBlur={onTidy} className={cn(inputClass, "w-28 text-base font-semibold")} />;
}

type TimesProps = {
  fields: ManualFields;
  offset: number;
  edit: (field: "start" | "end") => (e: React.ChangeEvent<HTMLInputElement>) => void;
  tidy: (field: "start" | "end") => () => void;
  endRef: React.Ref<HTMLInputElement>;
};

function ManualTimes({ fields, offset, edit, tidy, endRef }: TimesProps) {
  return (
    <div className="flex items-center gap-1">
      <Input aria-label="Start time" inputMode="numeric" autoComplete="off" value={fields.start} onChange={edit("start")} onBlur={tidy("start")} className={cn(inputClass, "w-16")} />
      <span aria-hidden className="text-muted-foreground">
        –
      </span>
      <Input ref={endRef} aria-label="End time" inputMode="numeric" autoComplete="off" value={fields.end} onChange={edit("end")} onBlur={tidy("end")} className={cn(inputClass, "w-16")} />
      {offset > 0 && (
        <span data-testid="end-day-offset" title="Ends on a later day" className="text-xs font-medium text-muted-foreground">
          +{offset}
        </span>
      )}
    </div>
  );
}
