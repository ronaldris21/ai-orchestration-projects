import { Button } from "@/components/ui/button";
import { type Concerns, describeConcerns } from "@/lib/time";

type Props = { concerns: Concerns; timeZone: string; onFix: () => void; onConfirm: () => void; disabled: boolean };

/** The question under the manual-entry bar when the entry overlaps the user's own entries or starts in the future (CLK-184). The safe answer holds the focus. */
export function EntryConfirm({ concerns, timeZone, onFix, onConfirm, disabled }: Props) {
  return (
    <div
      role="group"
      aria-label="Confirm entry"
      data-testid="entry-confirm"
      onKeyDown={(e) => e.key === "Escape" && onFix()}
      className="absolute top-full right-0 z-40 mt-2 flex w-[min(24rem,100%)] flex-col gap-3 rounded-lg border bg-popover p-4 text-popover-foreground shadow-md"
    >
      <div role="alert" className="flex flex-col gap-1">
        {describeConcerns(concerns, timeZone).map((line) => (
          <p key={line} className="text-sm font-medium">
            {line}
          </p>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" autoFocus onClick={onFix}>
          Back to the times
        </Button>
        <Button type="button" disabled={disabled} onClick={onConfirm}>
          Add anyway
        </Button>
      </div>
    </div>
  );
}
