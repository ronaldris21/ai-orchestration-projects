"use client";

import { formatInTimeZone } from "date-fns-tz";
import { useState } from "react";
import { createEntryAction } from "@/app/(app)/tracker/actions";
import { Button } from "@/components/ui/button";
import { editManualField, endDayOffset, formatClock, formatDuration, localDate, manualEntryRange, parseClock, parseDuration, type ManualField, type ManualFields } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BillableToggle } from "./billable-toggle";

type Notify = (kind: "error" | "info", text: string) => void;

const NETWORK_ERROR = "Couldn't reach the server. Try again.";
const inputClass =
  "h-10 rounded-md border border-transparent bg-transparent px-2 text-center text-sm tabular-nums outline-none hover:border-input focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function nowFields(timeZone: string): ManualFields {
  const now = formatInTimeZone(new Date(), timeZone, "HH:mm");
  return { start: now, end: now, duration: formatDuration(0) };
}

/** The manual-mode row of the timer bar: description, billable, start, end, date, duration and Add. */
export function ManualEntryForm({ timeZone, notify }: { timeZone: string; notify: Notify }) {
  const [description, setDescription] = useState("");
  const [billable, setBillable] = useState(false);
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
      const r = await createEntryAction({ description: description.trim(), billable, startAt: range.startAt.toISOString(), endAt: range.endAt.toISOString() });
      if (!r?.ok) return notify("error", r?.error ?? NETWORK_ERROR);
      setDescription("");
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
      <input
        type="text"
        aria-label="Description"
        placeholder="What have you worked on?"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        className="h-10 min-w-0 flex-1 basis-full rounded-md border border-transparent bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground hover:border-input focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:basis-auto"
      />
      <BillableToggle billable={billable} onToggle={() => setBillable((v) => !v)} />
      <div className="mx-1 hidden h-8 w-px bg-border sm:block" />
      <div className="flex items-center gap-1">
        <input aria-label="Start time" inputMode="numeric" autoComplete="off" value={fields.start} onChange={edit("start")} onBlur={tidy("start")} className={cn(inputClass, "w-16")} />
        <span aria-hidden className="text-muted-foreground">
          –
        </span>
        <input aria-label="End time" inputMode="numeric" autoComplete="off" value={fields.end} onChange={edit("end")} onBlur={tidy("end")} className={cn(inputClass, "w-16")} />
        {offset > 0 && (
          <span data-testid="end-day-offset" title="Ends on a later day" className="text-xs font-medium text-muted-foreground">
            +{offset}
          </span>
        )}
      </div>
      <input type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)} className={cn(inputClass, "w-36")} />
      <input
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
        className={cn(inputClass, "w-28 font-mono text-lg font-semibold")}
      />
      <Button type="submit" size="lg" disabled={saving} className="h-10 w-24 uppercase">
        Add
      </Button>
    </form>
  );
}
