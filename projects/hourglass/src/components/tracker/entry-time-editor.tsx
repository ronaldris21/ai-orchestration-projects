"use client";

import { useRef, useState } from "react";
import { Input, Label } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useEditedFields } from "@/lib/edited-fields";
import { useFormat } from "@/lib/format/provider";
import { type Concerns, editEntryRange, editedEndOffset, type EntrySpan, occurrenceNotes, rangeFields, type RangeFields, type TimeEdit } from "@/lib/time";
import { ClockNotes } from "./clock-notes";
import { SaveOrConfirm } from "./entry-confirm";
type Range = Extract<TimeEdit, { ok: true }>;
/** The times a Save changes. One that is left out stays as the server has it. */
export type MovedTimes = { startAt?: Date; endAt?: Date };

/** `range` without the times the entry already has, or null when it has both. */
function movedTimes({ startAt, endAt }: Range, entry: EntrySpan): MovedTimes | null {
  const moved = {
    ...(startAt.getTime() !== entry.startedAt.getTime() && { startAt }),
    ...(endAt.getTime() !== entry.endedAt.getTime() && { endAt }),
  };
  return moved.startAt || moved.endAt ? moved : null;
}

/** The overlap question and the range it is about. */
type Asked = { range: Range; concerns: Concerns };

/** The question while Save would still write the range it was asked about. A newer time that changes that range drops it. */
function standing(asked: Asked | null, preview: TimeEdit): Asked | null {
  const same = asked && preview.ok && asked.range.startAt.getTime() === preview.startAt.getTime() && asked.range.endAt.getTime() === preview.endAt.getTime();
  return same ? asked : null;
}

type Props = {
  entry: EntrySpan;
  timeZone: string;
  /** Saves the changed times. Answers the overlap question when the server wants a yes first (nothing was saved), else null. */
  onSave: (times: MovedTimes, confirmed: boolean) => Promise<Concerns | null>;
  children: React.ReactNode;
};

/** The entry's time range as a button that opens a small editor for the start date, start time and end time. */
export function EntryTimeEditor({ entry, timeZone, onSave, children }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        title="Edit start, end and date"
        className="inline-flex min-w-0 items-center rounded-md px-1 py-0.5 whitespace-nowrap outline-none transition-colors duration-(--duration-fast) hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-expanded:bg-accent"
      >
        {children}
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Edit time" className="w-[min(18rem,calc(100vw-1rem))] p-3">
        {open && (
          <RangeForm
            entry={entry}
            timeZone={timeZone}
            onCancel={() => setOpen(false)}
            onSave={async (times, confirmed) => {
              const asked = await onSave(times, confirmed);
              if (!asked) setOpen(false);
              return asked;
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

const clockInput = "text-center tabular-nums";

function RangeForm({ entry, timeZone, onSave, onCancel }: Pick<Props, "entry" | "timeZone" | "onSave"> & { onCancel: () => void }) {
  // `entry` moves on under the open editor, and Save writes only what was typed over it (CLK-418).
  const { shown, values, type, leave } = useEditedFields<RangeFields>(rangeFields(entry, timeZone));
  const [refused, setRefused] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [saving, setSaving] = useState(false);
  const endRef = useRef<HTMLInputElement>(null);
  const days = editedEndOffset(values, entry, timeZone);
  const { wallClock } = useFormat();
  const preview = editEntryRange(values, entry, timeZone, wallClock);
  const question = standing(asked, preview);
  // Why Save refused, for as long as it would: a newer time may have put it right.
  const error = refused && !preview.ok ? preview.error : null;
  const skipped = !preview.ok && preview.field ? preview.error : null;
  const bind = (key: keyof RangeFields) => ({
    value: shown[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setRefused(false);
      setAsked(null);
      type(key, e.target.value);
    },
    onBlur: () => leave(key),
  });

  const save = async (range: Range, confirmed: boolean) => {
    if (saving) return;
    const times = movedTimes(range, entry);
    if (!times) return onCancel(); // nothing to write
    setSaving(true);
    const concerns = await onSave(times, confirmed);
    setSaving(false);
    setAsked(concerns && { range, concerns });
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!preview.ok) return setRefused(true);
        await save(preview, false);
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="entry-edit-date">Date</Label>
        <Input id="entry-edit-date" type="date" autoFocus {...bind("date")} aria-invalid={!!error} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="entry-edit-start">Start time</Label>
          <Input id="entry-edit-start" autoComplete="off" {...bind("start")} aria-invalid={!!error} className={clockInput} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="entry-edit-end">
            End time{days > 0 && <sup className="ml-0.5 text-xs font-medium text-primary">+{days}</sup>}
          </Label>
          <Input id="entry-edit-end" ref={endRef} autoComplete="off" {...bind("end")} aria-invalid={!!error} className={clockInput} />
        </div>
      </div>
      <ClockNotes error={error ?? skipped} notes={preview.ok ? occurrenceNotes([preview.startAt, preview.endAt], timeZone, wallClock) : []} />
      <SaveOrConfirm
        size="sm"
        asked={question?.concerns ?? null}
        disabled={saving}
        onCancel={onCancel}
        onFix={() => {
          setAsked(null);
          endRef.current?.focus();
        }}
        onConfirm={() => question && void save(question.range, true)}
      />
    </form>
  );
}
