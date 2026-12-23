import { Button } from "@/components/ui/button";
import { type Concerns, describeConcerns } from "@/lib/time";
import { cn } from "@/lib/utils";

type Props = {
  concerns: Concerns;
  timeZone: string;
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
export function EntryConfirm({ concerns, timeZone, onFix, onConfirm, disabled, confirmLabel, backLabel = "Back to the times", floating = false, plain = false, takeFocus = true }: Props) {
  const { notes, entries, more } = describeConcerns(concerns, timeZone);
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

type SaveOrConfirmProps = Pick<Props, "timeZone" | "disabled" | "onFix" | "onConfirm"> & {
  /** The question to put to the user, or null while the times are still being typed. */
  asked: Concerns | null;
  onCancel: () => void;
  size?: React.ComponentProps<typeof Button>["size"];
};

/** The bottom row of a small time editor: Cancel and Save, replaced by the overlap question once the server asks one. */
export function SaveOrConfirm({ asked, timeZone, disabled, onFix, onConfirm, onCancel, size }: SaveOrConfirmProps) {
  if (asked) return <EntryConfirm plain concerns={asked} timeZone={timeZone} disabled={disabled} confirmLabel="Save anyway" onFix={onFix} onConfirm={onConfirm} />;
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
