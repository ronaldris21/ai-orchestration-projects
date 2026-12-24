"use client";

import { fromZonedTime } from "date-fns-tz";
import { useState } from "react";
import { BarPickers } from "@/components/tracker/bar-pickers";
import { BillableToggle } from "@/components/tracker/billable-toggle";
import { createManualEntry } from "@/components/tracker/create-manual-entry";
import { EntryConfirm } from "@/components/tracker/entry-confirm";
import { usePickState } from "@/components/tracker/use-pick-state";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FormError, Input, Label } from "@/components/ui/input";
import { useFormat } from "@/lib/format/provider";
import { editManualField, formatClock, planManualSubmit, type Concerns } from "@/lib/time";

/** Where the new entry starts: a local date, the minute of that day and how long it runs. */
export type Slot = { date: string; startMinute: number; minutes: number };

type Props = { slot: Slot | null; now: Date; timeZone: string; onClose: () => void; onSaved: () => void };

/** A labelled form for a past (or planned) entry, prefilled with the slot that was clicked. */
export function CreateDialog({ slot, now, timeZone, onClose, onSaved }: Props) {
  return (
    <Dialog open={slot !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogTitle>Add entry</DialogTitle>
        {slot && <CreateForm slot={slot} now={now} timeZone={timeZone} onClose={onClose} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  );
}

function CreateForm({ slot, now, timeZone, onClose, onSaved }: Props & { slot: Slot }) {
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(slot.date);
  const [start, setStart] = useState(formatClock(slot.startMinute));
  const [end, setEnd] = useState(formatClock(slot.startMinute + slot.minutes));
  const { picked, pick, toggleBillable } = usePickState();
  const [saving, setSaving] = useState(false);
  const [asked, setAsked] = useState<Concerns | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fmt = useFormat();
  // The duration follows the two clock fields, as in the tracker's manual form.
  const fields = editManualField({ start, end, duration: "" }, "end", end);
  const plan = planManualSubmit({ fields, edited: "end", date, timeZone, overnightConfirmed: false });
  const overnight = plan.kind === "confirm-overnight";
  const future = !!date && !!start && fromZonedTime(`${date}T${start}:00`, timeZone).getTime() > now.getTime();

  const save = async (confirmed: boolean) => {
    // Pressing Save under the two notes below is the answer to them; an overlap is still asked about.
    const final = planManualSubmit({ fields, edited: "end", date, timeZone, overnightConfirmed: true });
    if (final.kind !== "save") return setError(final.kind === "error" ? final.error : null);
    setSaving(true);
    setError(null);
    const entry = { description: description.trim(), billable: picked.billable, startAt: final.startAt, endAt: final.endAt, project: picked.project, tags: picked.tags };
    let result = await createManualEntry({ ...entry, confirmed });
    if ("concerns" in result && !result.concerns.overlap) result = await createManualEntry({ ...entry, confirmed: true });
    setSaving(false);
    if ("concerns" in result) return setAsked(result.concerns);
    if (!result.ok) return setError(result.error);
    onSaved();
  };
  const edit = (set: (value: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setAsked(null);
    set(e.target.value);
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!saving) void save(false);
      }}
    >
      <Label className="flex flex-col gap-2">
        Description
        <Input autoFocus value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What did you work on?" />
      </Label>
      <div className="flex items-center justify-between gap-2">
        <BarPickers project={picked.project} tags={picked.tags} onProject={(project) => pick({ project })} onTags={(tags) => pick({ tags })} />
        <BillableToggle billable={picked.billable} onToggle={toggleBillable} />
      </div>
      <WhenFields date={date} start={start} end={end} onDate={edit(setDate)} onStart={edit(setStart)} onEnd={edit(setEnd)} />
      {(overnight || future) && (
        <p className="text-xs text-muted-foreground">
          {overnight && `Ends the next day, ${fmt.duration(plan.seconds)} long. `}
          {future && "Starts in the future."}
        </p>
      )}
      <FormError message={error} />
      {asked ? (
        <EntryConfirm plain concerns={asked} disabled={saving} confirmLabel="Add anyway" onFix={() => setAsked(null)} onConfirm={() => void save(true)} />
      ) : (
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" pending={saving}>
            Save
          </Button>
        </div>
      )}
    </form>
  );
}

type Change = (e: React.ChangeEvent<HTMLInputElement>) => void;

function WhenFields({ date, start, end, onDate, onStart, onEnd }: { date: string; start: string; end: string; onDate: Change; onStart: Change; onEnd: Change }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1.4fr_1fr_1fr]">
      <Label className="col-span-2 flex flex-col gap-2 sm:col-span-1">
        Date
        <Input type="date" required value={date} onChange={onDate} />
      </Label>
      <Label className="flex flex-col gap-2">
        Start
        <Input type="time" required value={start} onChange={onStart} className="tabular-nums" />
      </Label>
      <Label className="flex flex-col gap-2">
        End
        <Input type="time" required value={end} onChange={onEnd} className="tabular-nums" />
      </Label>
    </div>
  );
}
