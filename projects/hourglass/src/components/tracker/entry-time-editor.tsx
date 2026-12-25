"use client";

import { useRef, useState } from "react";
import { Input, Label } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useEditedFields } from "@/lib/edited-fields";
import { useFormat } from "@/lib/format/provider";
import { type Concerns, editEntryRange, editedEndOffset, type EntrySpan, type MovedTimes, movedTimes, occurrenceNotes, overnightSeconds, rangeFields, type RangeFields, type TimeEdit } from "@/lib/time";
import { ClockNotes } from "./clock-notes";
import { SaveOrConfirm } from "./entry-confirm";
import { OvernightConfirm } from "./overnight-confirm";
import { useRowHold } from "./row-hold";
type Range = Extract<TimeEdit, { ok: true }>;

/** The question on show and the range it is about: "ends the next day?" for a range of `seconds`, or the overlap question. */
type Asked = { range: Range } & ({ seconds: number } | { concerns: Concerns });

/** The question while Save would still write the range it was asked about. A newer time that changes that range drops it. */
function standing(asked: Asked | null, preview: TimeEdit): Asked | null {
  const same = asked && preview.ok && asked.range.startAt.getTime() === preview.startAt.getTime() && asked.range.endAt.getTime() === preview.endAt.getTime();
  return same ? asked : null;
}

type Props = {
  entry: EntrySpan;
  timeZone: string;
  /**
   * Saves the changed times. Answers the overlap question when the server wants a yes first (nothing was saved), else
   * null. `onRefused` is called for any other refusal, which is told elsewhere: the editor then stays as typed.
   */
  onSave: (times: MovedTimes, confirmed: boolean, onRefused: () => void) => Promise<Concerns | null>;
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
        {open && <RangeForm entry={entry} timeZone={timeZone} onClose={() => setOpen(false)} onSave={onSave} />}
      </PopoverContent>
    </Popover>
  );
}

const clockInput = "text-center tabular-nums";

type FooterProps = { question: Asked | null; disabled: boolean; onSave: (range: Range, confirmed: boolean) => void; onFix: () => void; onCancel: () => void };

/** The bottom of the editor: the question on show, else Cancel and Save. */
function Footer({ question, disabled, onSave, onFix, onCancel }: FooterProps) {
  if (question && "seconds" in question) {
    return <OvernightConfirm plain seconds={question.seconds} disabled={disabled} onFix={onFix} onConfirm={() => onSave(question.range, false)} />;
  }
  return (
    <SaveOrConfirm
      size="sm"
      asked={question?.concerns ?? null}
      disabled={disabled}
      onCancel={onCancel}
      onFix={onFix}
      onConfirm={() => question && onSave(question.range, true)}
    />
  );
}

function RangeForm({ entry, timeZone, onSave, onClose }: Pick<Props, "entry" | "timeZone" | "onSave"> & { onClose: () => void }) {
  // `entry` moves on under the open editor, and Save writes only what was typed over it (CLK-418).
  const { shown, values, type, leave } = useEditedFields<RangeFields>(rangeFields(entry, timeZone));
  const [refused, setRefused] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [saving, setSaving] = useState(false);
  useRowHold(true); // mounted while the editor is open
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
    if (!times) return onClose(); // nothing to write
    setSaving(true);
    let denied = false;
    const concerns = await onSave(times, confirmed, () => (denied = true));
    setSaving(false);
    setAsked(concerns && { range, concerns });
    if (!concerns && !denied) onClose();
  };

  const fixTimes = () => {
    setAsked(null);
    endRef.current?.focus();
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!preview.ok) return setRefused(true);
        const seconds = overnightSeconds(values, preview, entry, timeZone);
        if (seconds !== null) return setAsked({ range: preview, seconds });
        await save(preview, false);
      }}
      onKeyDown={(e) => {
        // Escape says no to "ends the next day?" from anywhere in the editor: closing it would drop what was typed.
        if (e.key !== "Escape" || !question || !("seconds" in question)) return;
        e.stopPropagation();
        fixTimes();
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
      <Footer question={question} disabled={saving} onSave={save} onFix={fixTimes} onCancel={onClose} />
    </form>
  );
}
