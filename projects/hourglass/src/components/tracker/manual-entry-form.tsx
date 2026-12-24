"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Formatter } from "@/lib/format";
import { useFormat } from "@/lib/format/provider";
import { editManualField, endDayOffset, formatClock, localClock, localDate, parseClock, parseDuration, planManualSubmit, type Concerns, type ManualField, type ManualFields } from "@/lib/time";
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

function nowFields(timeZone: string, fmt: Formatter): ManualFields {
  const now = localClock(new Date(), timeZone);
  return { start: now, end: now, duration: fmt.durationExact(0) };
}

/** What Add is waiting on: the overnight question (CLK-152) or the overlap and future question (CLK-184). */
type Pending = { kind: "overnight"; seconds: number } | { kind: "concerns"; concerns: Concerns };

/** The manual-mode row of the timer bar: description, billable, start, end, date, duration and Add. */
export function ManualEntryForm({ timeZone, notify }: { timeZone: string; notify: Notify }) {
  const [description, setDescription] = useState("");
  const { picked, pick, toggleBillable, reset } = usePickState();
  const fmt = useFormat();
  const [fields, setFields] = useState(() => nowFields(timeZone, fmt));
  const [date, setDate] = useState(() => localDate(new Date(), timeZone));
  const [saving, setSaving] = useState(false);
  const [edited, setEdited] = useState<ManualField>("start");
  const [pending, setPending] = useState<Pending | null>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const offset = endDayOffset(fields);

  const edit = (field: ManualField) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setPending(null);
    setEdited(field);
    setFields((prev) => editManualField(prev, field, e.target.value));
  };
  const tidy = (field: "start" | "end") => () =>
    setFields((prev) => {
      const minutes = parseClock(prev[field]);
      return minutes === null ? prev : { ...prev, [field]: formatClock(minutes) };
    });

  const save = async (startAt: Date, endAt: Date, confirmed: boolean) => {
    setSaving(true);
    const r = await createManualEntry({ description: description.trim(), billable: picked.billable, startAt, endAt, project: picked.project, tags: picked.tags, confirmed });
    setSaving(false);
    if ("concerns" in r) return setPending({ kind: "concerns", concerns: r.concerns });
    if (!r.ok) return notify("error", r.error);
    setDescription("");
    reset();
    setFields(nowFields(timeZone, fmt));
    setEdited("start");
    notify("info", addedMessage(r.seconds, startAt, new Date(), fmt));
  };

  const editDate = (value: string) => {
    setPending(null);
    setDate(value);
  };

  const fixTimes = () => {
    setPending(null);
    endRef.current?.focus();
  };

  const submit = async (overnightConfirmed: boolean, confirmed = false) => {
    if (saving) return;
    const plan = planManualSubmit({ fields, edited, date, timeZone, overnightConfirmed });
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
      <ManualTimes fields={fields} offset={offset} edit={edit} tidy={tidy} endRef={endRef} />
      <Input type="date" aria-label="Date" value={date} onChange={(e) => editDate(e.target.value)} className={cn(inputClass, "w-36")} />
      <DurationField value={fields.duration} onChange={edit("duration")} onTidy={() => setFields((prev) => tidyDuration(prev, fmt))} />
      <Button type="submit" size="lg" disabled={saving} className="flex-1 @[980px]:w-24 @[980px]:flex-none">
        Add
      </Button>
      {pending?.kind === "overnight" && <OvernightConfirm seconds={pending.seconds} disabled={saving} onFix={fixTimes} onConfirm={() => void submit(true)} />}
      {pending?.kind === "concerns" && <EntryConfirm floating confirmLabel="Add anyway" concerns={pending.concerns} disabled={saving} onFix={fixTimes} onConfirm={() => void submit(true, true)} />}
    </form>
  );
}

function tidyDuration(fields: ManualFields, fmt: Formatter): ManualFields {
  const parsed = parseDuration(fields.duration);
  return parsed.ok ? { ...fields, duration: fmt.durationExact(parsed.seconds) } : fields;
}

function DurationField({ value, onChange, onTidy }: { value: string; onChange: React.ChangeEventHandler<HTMLInputElement>; onTidy: () => void }) {
  return <Input aria-label="Duration" autoComplete="off" value={value} onChange={onChange} onBlur={onTidy} className={cn(inputClass, "w-28 text-base font-semibold")} />;
}

type TimesProps = {
  fields: ManualFields;
  offset: number;
  edit: (field: ManualField) => (e: React.ChangeEvent<HTMLInputElement>) => void;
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
