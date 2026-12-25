"use client";

import { useRef, useState } from "react";
import { Input, Label } from "@/components/ui/input";
import { useFormat } from "@/lib/format/provider";
import { type Concerns, editStartTime, localDate, localDateTime, occurrenceNotes } from "@/lib/time";
import { cn } from "@/lib/utils";
import { ClockNotes } from "./clock-notes";
import { SaveOrConfirm } from "./entry-confirm";

/**
 * What saving a new start came back with: saved (null), a message about the time itself, the overlap question (CLK-223),
 * or the start the timer has now, when that is not the one the editor showed and nothing was saved (CLK-422).
 */
export type StartAnswer = { error: string } | { concerns: Concerns } | { changedTo: Date } | null;

type Props = {
  startedAt: number;
  timeZone: string;
  /** The server's clock as this tab estimates it, to refuse a future start before asking. Without it only the server checks. */
  serverNow?: () => number;
  /** `shownStart` is the start the editor showed when the save was asked for. */
  onSave: (startedAt: Date, confirmed: boolean, shownStart: Date) => Promise<StartAnswer>;
  onClose: () => void;
  /** Overrides where the card sits; by default it hangs under the timer bar. */
  className?: string;
};

/** The running timer's start time as a small form (timer bar and calendar dialog). A start that overlaps finished entries asks first. */
export function StartEditor({ startedAt, timeZone, serverNow, onSave, onClose, className }: Props) {
  const [value, setValue] = useState(() => localDateTime(new Date(startedAt), timeZone));
  // The start the form showed. `startedAt` moves on under an open form, and a newer one is not what the person saw (CLK-422).
  const [shown, setShown] = useState(startedAt);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ at: Date; concerns: Concerns } | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fmt = useFormat();
  const { wallClock } = fmt;
  const typed = editStartTime(value, new Date(shown), timeZone, wallClock);

  const save = async (at: Date, confirmed: boolean) => {
    setSaving(true);
    const answer = await onSave(at, confirmed, new Date(shown));
    setSaving(false);
    if (!answer) return onClose();
    if ("concerns" in answer) return setAsked({ at, concerns: answer.concerns });
    setAsked(null);
    if ("error" in answer) return setError(answer.error);
    setShown(answer.changedTo.getTime()); // named below, so the next Save is over it
    const day = fmt.date(localDate(answer.changedTo, timeZone));
    setError(`Not saved: this timer now starts ${day}, ${fmt.time(answer.changedTo)}. It changed somewhere else. Save again to use your time.`);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || asked) return;
    if (!typed.ok) return setError(typed.error);
    if (serverNow && typed.startAt.getTime() > serverNow()) return setError("The start time can't be in the future.");
    void save(typed.startAt, false);
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => e.key === "Escape" && !asked && onClose()}
      aria-label="Edit start time"
      className={cn("absolute top-full right-0 z-40 mt-2 flex w-[min(18rem,100%)] flex-col gap-3 rounded-lg border bg-popover p-4 text-popover-foreground shadow-md", className)}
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
      <ClockNotes notes={typed.ok && !error ? occurrenceNotes([typed.startAt], timeZone, wallClock) : []} />
      <SaveOrConfirm
        asked={asked?.concerns ?? null}
        disabled={saving}
        onCancel={onClose}
        onFix={() => {
          setAsked(null);
          inputRef.current?.focus();
        }}
        onConfirm={() => asked && void save(asked.at, true)}
      />
    </form>
  );
}
