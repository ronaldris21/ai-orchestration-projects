"use client";

import { useState } from "react";
import { createManualEntry, type NewManualEntry } from "@/components/tracker/create-manual-entry";
import { usePickState } from "@/components/tracker/use-pick-state";
import { useFormat } from "@/lib/format/provider";
import { editManualField, formatClock, manualEntryRange, parseClock, planManualSubmit, type Concerns, type ManualField, type ManualFields } from "@/lib/time";
import type { Draft } from "./types";

/** What Save is waiting on: the overnight question (CLK-152) or the overlap and future question (CLK-184). */
export type Pending = { kind: "overnight"; seconds: number } | { kind: "concerns"; concerns: Concerns };

const fieldsOf = ({ startMinute, endMinute }: Draft, duration: (seconds: number) => string): ManualFields => ({
  start: formatClock(startMinute),
  end: formatClock(endMinute),
  duration: duration((endMinute - startMinute) * 60),
});

const tidyClock = (value: string) => {
  const minutes = parseClock(value);
  return minutes === null ? value : formatClock(minutes);
};

type Options = { draft: Draft; timeZone: string; onSaved: (date: string) => void };

/** The form that adds an entry on the slot the user picked. It saves through the tracker's own action and its questions. */
export function useAddEntry({ draft, timeZone, onSaved }: Options) {
  const [description, setDescription] = useState("");
  const picks = usePickState();
  const { durationExact } = useFormat();
  const [fields, setFields] = useState(() => fieldsOf(draft, durationExact));
  const [date, setDate] = useState(draft.date);
  const [edited, setEdited] = useState<ManualField>("start");
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const range = manualEntryRange(fields, date, timeZone);
  // Read at render: the dialog says so before Save, and Save is then the user's yes (CLK-184 asks once, not twice).
  const [openedAt] = useState(() => Date.now());
  const future = range.ok && range.startAt.getTime() > openedAt;

  const changed = () => {
    setPending(null);
    setError(null);
  };

  const save = async (times: Pick<NewManualEntry, "startAt" | "endAt">, confirmed: boolean) => {
    setSaving(true);
    const entry = { description: description.trim(), billable: picks.picked.billable, project: picks.picked.project, tags: picks.picked.tags, ...times };
    let result = await createManualEntry({ ...entry, confirmed });
    const onlyFuture = "concerns" in result && result.concerns.future && !result.concerns.overlap;
    if (onlyFuture && future) result = await createManualEntry({ ...entry, confirmed: true });
    setSaving(false);
    if ("concerns" in result) return setPending({ kind: "concerns", concerns: result.concerns });
    if (!result.ok) return setError(result.error);
    onSaved(date);
  };

  const submit = async (overnightConfirmed: boolean, confirmed = false) => {
    if (saving) return;
    const plan = planManualSubmit({ fields, edited, date, timeZone, overnightConfirmed });
    if (plan.kind === "error") return setError(plan.error);
    if (plan.kind === "confirm-overnight") return setPending({ kind: "overnight", seconds: plan.seconds });
    changed();
    await save({ startAt: plan.startAt, endAt: plan.endAt }, confirmed);
  };

  return {
    description,
    setDescription,
    picks,
    fields,
    date,
    future,
    pending,
    error,
    saving,
    submit,
    dismiss: changed,
    editDate: (value: string) => {
      changed();
      setDate(value);
    },
    edit: (field: ManualField) => (e: React.ChangeEvent<HTMLInputElement>) => {
      changed();
      setEdited(field);
      setFields((prev) => editManualField(prev, field, e.target.value));
    },
    tidy: (field: "start" | "end") => () => setFields((prev) => ({ ...prev, [field]: tidyClock(prev[field]) })),
  };
}
