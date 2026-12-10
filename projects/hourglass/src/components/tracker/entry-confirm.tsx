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
  /** Hangs under the manual-entry bar. Off, it sits where it is placed: in a popover or a row. */
  floating?: boolean;
};

/**
 * The question before a time write that overlaps the user's own entries or starts in the future (CLK-184, CLK-219): which
 * entries overlap (up to three, then "and N more"), a way back and a yes. The safe answer holds the focus.
 */
export function EntryConfirm({ concerns, timeZone, onFix, onConfirm, disabled, confirmLabel, backLabel = "Back to the times", floating = false }: Props) {
  const { notes, entries, more } = describeConcerns(concerns, timeZone);
  return (
    <div
      role="group"
      aria-label="Confirm entry"
      data-testid="entry-confirm"
      onKeyDown={(e) => e.key === "Escape" && onFix()}
      className={cn(
        "flex flex-col gap-3 rounded-lg border bg-popover p-4 text-popover-foreground shadow-md",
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
              <li key={i} data-testid="entry-confirm-overlap" className="flex min-w-0 justify-between gap-3">
                <span className="truncate">{e.description || <span className="text-muted-foreground">(no description)</span>}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{e.range}</span>
              </li>
            ))}
          </ul>
        )}
        {more && <p className="text-sm text-muted-foreground">{more}</p>}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" autoFocus onClick={onFix}>
          {backLabel}
        </Button>
        <Button type="button" disabled={disabled} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}
