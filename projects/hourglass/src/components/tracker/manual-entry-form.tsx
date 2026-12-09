"use client";

import { formatInTimeZone } from "date-fns-tz";
import { useRef, useState } from "react";
import { createEntryAction } from "@/app/(app)/tracker/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { editManualField, endDayOffset, formatClock, formatDuration, localDate, parseClock, parseDuration, planManualSubmit, type ManualField, type ManualFields } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BarPickers } from "./bar-pickers";
import { BillableToggle } from "./billable-toggle";
import { OvernightConfirm } from "./overnight-confirm";
import { usePickState } from "./use-pick-state";

type Notify = (kind: "error" | "info", text: string) => void;

const NETWORK_ERROR = "Couldn't reach the server. Try again.";
const inputClass = "h-10 px-2 text-center tabular-nums";

function nowFields(timeZone: string): ManualFields {
  const now = formatInTimeZone(new Date(), timeZone, "HH:mm");
  return { start: now, end: now, duration: formatDuration(0) };
}

type NewManualEntry = { description: string; billable: boolean; startAt: Date; endAt: Date; project: { id: string } | null; tags: { id: string }[] };

async function createManualEntry(entry: NewManualEntry): Promise<{ ok: true; seconds: number } | { ok: false; error: string }> {
  try {
    const r = await createEntryAction({
      description: entry.description,
      billable: entry.billable,
      startAt: entry.startAt.toISOString(),
      endAt: entry.endAt.toISOString(),
      projectId: entry.project?.id ?? null,
      tagIds: entry.tags.map((t) => t.id),
    });
    return r?.ok ? { ok: true, seconds: r.value.durationSeconds } : { ok: false, error: r?.error ?? NETWORK_ERROR };
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}

/** The manual-mode row of the timer bar: description, billable, start, end, date, duration and Add. */
export function ManualEntryForm({ timeZone, notify }: { timeZone: string; notify: Notify }) {
  const [description, setDescription] = useState("");
  const { picked, pick, toggleBillable, reset } = usePickState();
  const [fields, setFields] = useState(() => nowFields(timeZone));
  const [date, setDate] = useState(() => localDate(new Date(), timeZone));
  const [saving, setSaving] = useState(false);
  const [edited, setEdited] = useState<ManualField>("start");
  const [overnightSeconds, setOvernightSeconds] = useState<number | null>(null);
  const endRef = useRef<HTMLInputElement>(null);
  const offset = endDayOffset(fields);

  const edit = (field: ManualField) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setOvernightSeconds(null);
    setEdited(field);
    setFields((prev) => editManualField(prev, field, e.target.value));
  };
  const tidy = (field: "start" | "end") => () =>
    setFields((prev) => {
      const minutes = parseClock(prev[field]);
      return minutes === null ? prev : { ...prev, [field]: formatClock(minutes) };
    });

  const save = async (startAt: Date, endAt: Date) => {
    setSaving(true);
    const r = await createManualEntry({ description: description.trim(), billable: picked.billable, startAt, endAt, project: picked.project, tags: picked.tags });
    setSaving(false);
    if (!r.ok) return notify("error", r.error);
    setDescription("");
    reset();
    setFields(nowFields(timeZone));
    setEdited("start");
    notify("info", `Added ${formatDuration(r.seconds)}.`);
  };

  const editDate = (value: string) => {
    setOvernightSeconds(null);
    setDate(value);
  };

  const fixTimes = () => {
    setOvernightSeconds(null);
    endRef.current?.focus();
  };

  const submit = async (overnightConfirmed: boolean) => {
    if (saving) return;
    const plan = planManualSubmit({ fields, edited, date, timeZone, overnightConfirmed });
    if (plan.kind === "error") return notify("error", plan.error);
    if (plan.kind === "confirm-overnight") return setOvernightSeconds(plan.seconds);
    setOvernightSeconds(null);
    await save(plan.startAt, plan.endAt);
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
      <DurationField value={fields.duration} onChange={edit("duration")} onTidy={() => setFields((prev) => tidyDuration(prev))} />
      <Button type="submit" size="lg" disabled={saving} className="flex-1 @[980px]:w-24 @[980px]:flex-none">
        Add
      </Button>
      {overnightSeconds !== null && (
        <OvernightConfirm seconds={overnightSeconds} disabled={saving} onFix={fixTimes} onConfirm={() => void submit(true)} />
      )}
    </form>
  );
}

function tidyDuration(fields: ManualFields): ManualFields {
  const parsed = parseDuration(fields.duration);
  return parsed.ok ? { ...fields, duration: formatDuration(parsed.seconds) } : fields;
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
