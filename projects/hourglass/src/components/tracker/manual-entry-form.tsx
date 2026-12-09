"use client";

import { formatInTimeZone } from "date-fns-tz";
import { useState } from "react";
import { createEntryAction } from "@/app/(app)/tracker/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { editManualField, endDayOffset, formatClock, formatDuration, localDate, manualEntryRange, parseClock, parseDuration, type ManualField, type ManualFields } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BarPickers } from "./bar-pickers";
import { BillableToggle } from "./billable-toggle";
import { usePickState } from "./use-pick-state";

type Notify = (kind: "error" | "info", text: string) => void;

const NETWORK_ERROR = "Couldn't reach the server. Try again.";
const inputClass = "h-10 px-2 text-center tabular-nums";

function nowFields(timeZone: string): ManualFields {
  const now = formatInTimeZone(new Date(), timeZone, "HH:mm");
  return { start: now, end: now, duration: formatDuration(0) };
}

/** The manual-mode row of the timer bar: description, billable, start, end, date, duration and Add. */
export function ManualEntryForm({ timeZone, notify }: { timeZone: string; notify: Notify }) {
  const [description, setDescription] = useState("");
  const { picked, pick, toggleBillable, reset } = usePickState();
  const [fields, setFields] = useState(() => nowFields(timeZone));
  const [date, setDate] = useState(() => localDate(new Date(), timeZone));
  const [saving, setSaving] = useState(false);
  const offset = endDayOffset(fields);

  const edit = (field: ManualField) => (e: React.ChangeEvent<HTMLInputElement>) => setFields((prev) => editManualField(prev, field, e.target.value));
  const tidy = (field: "start" | "end") => () =>
    setFields((prev) => {
      const minutes = parseClock(prev[field]);
      return minutes === null ? prev : { ...prev, [field]: formatClock(minutes) };
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const range = manualEntryRange(fields, date, timeZone);
    if (!range.ok) return notify("error", range.error);
    setSaving(true);
    try {
      const r = await createEntryAction({
        description: description.trim(),
        billable: picked.billable,
        startAt: range.startAt.toISOString(),
        endAt: range.endAt.toISOString(),
        projectId: picked.project?.id ?? null,
        tagIds: picked.tags.map((t) => t.id),
      });
      if (!r?.ok) return notify("error", r?.error ?? NETWORK_ERROR);
      setDescription("");
      reset();
      setFields(nowFields(timeZone));
      notify("info", `Added ${formatDuration(r.value.durationSeconds)}.`);
    } catch {
      notify("error", NETWORK_ERROR);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} aria-label="Add a past entry" className="contents">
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
      <ManualTimes fields={fields} offset={offset} edit={edit} tidy={tidy} />
      <Input type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)} className={cn(inputClass, "w-36")} />
      <Input
        aria-label="Duration"
        autoComplete="off"
        value={fields.duration}
        onChange={edit("duration")}
        onBlur={() =>
          setFields((prev) => {
            const parsed = parseDuration(prev.duration);
            return parsed.ok ? { ...prev, duration: formatDuration(parsed.seconds) } : prev;
          })
        }
        className={cn(inputClass, "w-28 text-base font-semibold")}
      />
      <Button type="submit" size="lg" disabled={saving} className="flex-1 @[980px]:w-24 @[980px]:flex-none">
        Add
      </Button>
    </form>
  );
}

type TimesProps = {
  fields: ManualFields;
  offset: number;
  edit: (field: ManualField) => (e: React.ChangeEvent<HTMLInputElement>) => void;
  tidy: (field: "start" | "end") => () => void;
};

function ManualTimes({ fields, offset, edit, tidy }: TimesProps) {
  return (
    <div className="flex items-center gap-1">
      <Input aria-label="Start time" inputMode="numeric" autoComplete="off" value={fields.start} onChange={edit("start")} onBlur={tidy("start")} className={cn(inputClass, "w-16")} />
      <span aria-hidden className="text-muted-foreground">
        –
      </span>
      <Input aria-label="End time" inputMode="numeric" autoComplete="off" value={fields.end} onChange={edit("end")} onBlur={tidy("end")} className={cn(inputClass, "w-16")} />
      {offset > 0 && (
        <span data-testid="end-day-offset" title="Ends on a later day" className="text-xs font-medium text-muted-foreground">
          +{offset}
        </span>
      )}
    </div>
  );
}
