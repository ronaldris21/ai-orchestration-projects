"use client";

import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import type { Concerns } from "@/lib/time";
import { EntryConfirm } from "./entry-confirm";

const LOCAL_FORMAT = "yyyy-MM-dd'T'HH:mm:ss";

/** What saving a new start came back with: saved (null), a message about the time itself, or the overlap question (CLK-223). */
export type StartAnswer = { error: string } | { concerns: Concerns } | null;

type Props = {
  startedAt: number;
  timeZone: string;
  serverNow: () => number;
  onSave: (startedAt: Date, confirmed: boolean) => Promise<StartAnswer>;
  onClose: () => void;
};

/** The running timer's start time as a small form under the timer bar. A start that overlaps finished entries asks first. */
export function StartEditor({ startedAt, timeZone, serverNow, onSave, onClose }: Props) {
  const [value, setValue] = useState(() => formatInTimeZone(startedAt, timeZone, LOCAL_FORMAT));
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ at: Date; concerns: Concerns } | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const save = async (at: Date, confirmed: boolean) => {
    setSaving(true);
    const answer = await onSave(at, confirmed);
    setSaving(false);
    if (!answer) return onClose();
    if ("concerns" in answer) return setAsked({ at, concerns: answer.concerns });
    setAsked(null);
    setError(answer.error);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || asked) return;
    const at = value ? fromZonedTime(value, timeZone) : null;
    if (!at || Number.isNaN(at.getTime())) return setError("Enter a date and time.");
    if (at.getTime() > serverNow()) return setError("The start time can't be in the future.");
    void save(at, false);
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => e.key === "Escape" && !asked && onClose()}
      aria-label="Edit start time"
      className="absolute top-full right-0 z-40 mt-2 flex w-[min(18rem,100%)] flex-col gap-3 rounded-lg border bg-popover p-4 text-popover-foreground shadow-md"
    >
      <Label htmlFor="timer-start">Start time</Label>
      <Input
        id="timer-start"
        ref={inputRef}
        type="datetime-local"
        step={1}
        autoFocus
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "timer-start-error" : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
          setAsked(null);
        }}
      />
      {error && (
        <p id="timer-start-error" role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {asked ? (
        <EntryConfirm
          plain
          concerns={asked.concerns}
          timeZone={timeZone}
          disabled={saving}
          confirmLabel="Save anyway"
          onFix={() => {
            setAsked(null);
            inputRef.current?.focus();
          }}
          onConfirm={() => void save(asked.at, true)}
        />
      ) : (
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            Save
          </Button>
        </div>
      )}
    </form>
  );
}
