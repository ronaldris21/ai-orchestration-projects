"use client";

import { BarPickers } from "@/components/tracker/bar-pickers";
import { BillableToggle } from "@/components/tracker/billable-toggle";
import { EntryConfirm } from "@/components/tracker/entry-confirm";
import { OvernightConfirm } from "@/components/tracker/overnight-confirm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FormError, Input, Label } from "@/components/ui/input";
import type { Draft } from "./types";
import { useAddEntry } from "./use-add-entry";

type Props = { draft: Draft | null; timeZone: string; onClose: () => void; onSaved: (date: string) => void };
type Form = ReturnType<typeof useAddEntry>;

function Field({ id, label, className, ...props }: React.ComponentProps<typeof Input> & { id: string; label: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} autoComplete="off" className={className} {...props} />
    </div>
  );
}

function Times({ form }: { form: Form }) {
  const { fields, date, edit, tidy, editDate } = form;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Field id="add-date" label="Date" type="date" value={date} onChange={(e) => editDate(e.target.value)} />
      <Field id="add-start" label="Start" inputMode="numeric" className="tabular-nums" value={fields.start} onChange={edit("start")} onBlur={tidy("start")} />
      <Field id="add-end" label="End" inputMode="numeric" className="tabular-nums" value={fields.end} onChange={edit("end")} onBlur={tidy("end")} />
      <Field id="add-duration" label="Duration" className="font-semibold tabular-nums" value={fields.duration} onChange={edit("duration")} />
    </div>
  );
}

function Footer({ form, timeZone, onClose }: { form: Form; timeZone: string; onClose: () => void }) {
  const { pending, saving, submit, dismiss } = form;
  if (pending?.kind === "concerns") {
    return <EntryConfirm plain confirmLabel="Add anyway" concerns={pending.concerns} timeZone={timeZone} disabled={saving} onFix={dismiss} onConfirm={() => void submit(true, true)} />;
  }
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="ghost" onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" pending={saving}>
        Save
      </Button>
      {pending?.kind === "overnight" && <OvernightConfirm seconds={pending.seconds} disabled={saving} onFix={dismiss} onConfirm={() => void submit(true)} />}
    </div>
  );
}

function AddEntryForm({ draft, timeZone, onClose, onSaved }: Props & { draft: Draft }) {
  const form = useAddEntry({ draft, timeZone, onSaved });
  const { picked, pick, toggleBillable } = form.picks;
  return (
    <form
      className="relative flex flex-col gap-4"
      aria-label="Add entry"
      onSubmit={(e) => {
        e.preventDefault();
        void form.submit(false);
      }}
    >
      <Field id="add-description" label="Description" placeholder="What did you work on?" value={form.description} onChange={(e) => form.setDescription(e.target.value)} />
      <div className="flex flex-wrap items-center gap-1">
        <BarPickers project={picked.project} tags={picked.tags} onProject={(project) => pick({ project })} onTags={(tags) => pick({ tags })} />
        <BillableToggle billable={picked.billable} onToggle={toggleBillable} />
      </div>
      <Times form={form} />
      {form.future && <p className="text-sm text-muted-foreground">This time is in the future. Save adds it anyway.</p>}
      <FormError message={form.error} />
      <Footer form={form} timeZone={timeZone} onClose={onClose} />
    </form>
  );
}

/** A labelled form, prefilled with the slot that was clicked. */
export function AddEntryDialog({ draft, ...props }: Props) {
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto">
        <DialogTitle>Add entry</DialogTitle>
        {draft && <AddEntryForm key={`${draft.date}:${draft.startMinute}`} draft={draft} {...props} />}
      </DialogContent>
    </Dialog>
  );
}
