"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { editEntryRange, editedEndOffset, rangeFields, type RangeFields, type TimeEdit } from "@/lib/time";
import type { EntryView } from "./entry-row";

type Props = {
  entry: Pick<EntryView, "startedAt" | "endedAt">;
  timeZone: string;
  /** Saves the new range. */
  onSave: (range: Extract<TimeEdit, { ok: true }>) => void;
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
            onSave={(range) => {
              setOpen(false);
              onSave(range);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

const clockInput = "text-center tabular-nums";

function RangeForm({ entry, timeZone, onSave, onCancel }: Pick<Props, "entry" | "timeZone" | "onSave"> & { onCancel: () => void }) {
  const [fields, setFields] = useState<RangeFields>(() => rangeFields(entry, timeZone));
  const [error, setError] = useState<string | null>(null);
  const days = editedEndOffset(fields, entry, timeZone);
  const set = (key: keyof RangeFields) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setFields((prev) => ({ ...prev, [key]: e.target.value }));
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const range = editEntryRange(fields, entry, timeZone);
        if (range.ok) onSave(range);
        else setError(range.error);
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="entry-edit-date">Date</Label>
        <Input id="entry-edit-date" type="date" autoFocus value={fields.date} onChange={set("date")} aria-invalid={!!error} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="entry-edit-start">Start time</Label>
          <Input id="entry-edit-start" autoComplete="off" value={fields.start} onChange={set("start")} aria-invalid={!!error} className={clockInput} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="entry-edit-end">
            End time{days > 0 && <sup className="ml-0.5 text-xs font-medium text-primary">+{days}</sup>}
          </Label>
          <Input id="entry-edit-end" autoComplete="off" value={fields.end} onChange={set("end")} aria-invalid={!!error} className={clockInput} />
        </div>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm">
          Save
        </Button>
      </div>
    </form>
  );
}
