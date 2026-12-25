import { useEffect, useRef, useState } from "react";
import { getTimerAction } from "@/app/(app)/tracker/actions";
import { loadEntriesSince } from "@/app/(app)/tracker/entry-list-actions";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import { type Concerns, describeConcerns, localDate } from "@/lib/time";
import type { OverlapEntry } from "@/lib/time/overlap";
import { cn } from "@/lib/utils";

const REREAD_MS = 2_000;

type Props = {
  concerns: Concerns;
  onFix: () => void;
  onConfirm: () => void;
  disabled: boolean;
  /** The yes button: "Add anyway", "Save anyway", "Duplicate anyway". */
  confirmLabel: string;
  /** The safe answer, which holds the focus. */
  backLabel?: string;
  /** Hangs under the manual-entry bar as a card. Off, it sits where it is placed: in a row (a card) or in a popover (`plain`). */
  floating?: boolean;
  /** No card of its own, for a place that already is one. */
  plain?: boolean;
  /** Off, the question waits without pulling the focus from what the user is typing elsewhere. */
  takeFocus?: boolean;
};

/**
 * The question before a time write that overlaps the user's own entries or starts in the future (CLK-184, CLK-219): which
 * entries overlap (up to three, then "and N more"), a way back and a yes. The safe answer holds the focus.
 */
export function EntryConfirm({ concerns, onFix, onConfirm, disabled, confirmLabel, backLabel = "Back to the times", floating = false, plain = false, takeFocus = true }: Props) {
  const { notes, entries, more } = describeConcerns(useConcernsNow(concerns, onFix), useFormat().span);
  return (
    <div
      role="group"
      aria-label="Confirm entry"
      data-testid="entry-confirm"
      onKeyDown={(e) => e.key === "Escape" && onFix()}
      className={cn(
        "flex flex-col gap-3 text-popover-foreground",
        plain ? "p-1" : "rounded-lg border bg-popover p-4 shadow-md",
        floating ? "absolute top-full right-0 z-40 mt-2 w-[min(24rem,100%)]" : "w-full",
      )}
    >
      <div role="alert" className="flex flex-col gap-1">
        {notes.map((note) => (
          <p key={note} className="text-sm font-medium">
            {note}
          </p>
        ))}
        {entries.length > 0 && (
          <ul className="flex flex-col gap-0.5 text-sm">
            {entries.map((e, i) => (
              <li key={i} data-testid="entry-confirm-overlap" className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0 break-words">{e.description || <span className="text-muted-foreground">(no description)</span>}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{e.range}</span>
              </li>
            ))}
          </ul>
        )}
        {more && <p className="text-sm text-muted-foreground">{more}</p>}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" autoFocus={takeFocus} onClick={onFix}>
          {backLabel}
        </Button>
        <Button type="button" disabled={disabled} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * The concerns, with the entries they name as they are now (CLK-372). The server answered with what it saw, but a running
 * timer goes on: while one is named it is read again, and once stopped, here or in another tab, its line shows the end it
 * got. `onGone` drops the question when that entry is no longer there at all.
 */
function useConcernsNow(concerns: Concerns, onGone: () => void): Concerns {
  const { timeZone } = useFormat();
  const { overlap } = concerns;
  const running = overlap?.entries.find((e) => e.running);
  const [read, setRead] = useState<{ of: OverlapEntry; now: OverlapEntry }>();
  const gone = useRef(onGone);
  useEffect(() => {
    gone.current = onGone;
  });
  useEffect(() => {
    if (running) return followRunning(running, timeZone, (now) => setRead({ of: running, now }), () => gone.current());
  }, [running, timeZone]);
  if (!overlap || !read) return concerns;
  return { ...concerns, overlap: { ...overlap, entries: overlap.entries.map((e) => (e === read.of ? read.now : e)) } };
}

/**
 * Reads the running entry `asked` until it has stopped, and answers how to leave off. It is the caller's timer with that
 * start, then that id. One that is neither running nor listed and never was the caller's timer (a teammate's, on their
 * timesheet) can't be read from here and stays as asked.
 */
function followRunning(asked: OverlapEntry, timeZone: string, show: (now: OverlapEntry) => void, gone: () => void): () => void {
  let id: string | undefined;
  let start = asked.startedAt;
  let next: ReturnType<typeof setTimeout>;
  let left = false;
  const same = (e: { id: string | null; startedAt: Date }) => (id ? e.id === id : e.startedAt.getTime() === asked.startedAt.getTime());

  /** The running timer when it is the entry asked about, null when it is not, undefined when the server can't be read. */
  const readRunning = async () => {
    const snapshot = await getTimerAction().catch(() => undefined);
    if (!snapshot) return undefined;
    const live = snapshot.running && { ...snapshot.running, startedAt: new Date(snapshot.running.startedAt) };
    return live && same(live) ? live : null;
  };
  /** True once there is nothing more to read. A read that fails is tried again. */
  const read = async (): Promise<boolean> => {
    if (document.visibilityState !== "visible") return false;
    const live = await readRunning();
    if (live === undefined || left) return false;
    if (live) {
      id = live.id;
      start = live.startedAt;
      show({ ...asked, description: live.description, startedAt: start });
      return false;
    }
    const list = await loadEntriesSince(localDate(start, timeZone)).catch(() => undefined);
    if (!list?.ok || left) return false;
    const stopped = list.value.entries.find(same);
    if (stopped) show({ description: stopped.description, startedAt: stopped.startedAt, endedAt: stopped.endedAt });
    else if (id) gone();
    return true;
  };
  const poll = async () => {
    if (!(await read()) && !left) next = setTimeout(poll, REREAD_MS);
  };
  void poll();

  return () => {
    left = true;
    clearTimeout(next);
  };
}

type SaveOrConfirmProps = Pick<Props, "disabled" | "onFix" | "onConfirm"> & {
  /** The question to put to the user, or null while the times are still being typed. */
  asked: Concerns | null;
  onCancel: () => void;
  size?: React.ComponentProps<typeof Button>["size"];
};

/** The bottom row of a small time editor: Cancel and Save, replaced by the overlap question once the server asks one. */
export function SaveOrConfirm({ asked, disabled, onFix, onConfirm, onCancel, size }: SaveOrConfirmProps) {
  if (asked) return <EntryConfirm plain concerns={asked} disabled={disabled} confirmLabel="Save anyway" onFix={onFix} onConfirm={onConfirm} />;
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="ghost" size={size} onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" size={size} disabled={disabled}>
        Save
      </Button>
    </div>
  );
}
