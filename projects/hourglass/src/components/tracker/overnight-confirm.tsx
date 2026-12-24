import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";

type Props = { seconds: number; onFix: () => void; onConfirm: () => void; disabled: boolean };

/** The question under the manual-entry bar when the end is earlier than the start: fix the times, or save it as ending the next day. */
export function OvernightConfirm({ seconds, onFix, onConfirm, disabled }: Props) {
  const fmt = useFormat();
  return (
    <div
      role="group"
      aria-label="Confirm overnight entry"
      data-testid="overnight-confirm"
      onKeyDown={(e) => e.key === "Escape" && onFix()}
      className="absolute top-full right-0 z-40 mt-2 flex w-[min(24rem,100%)] flex-col gap-3 rounded-lg border bg-popover p-4 text-popover-foreground shadow-md"
    >
      <div className="flex flex-col gap-1">
        <p role="alert" className="text-sm font-medium text-destructive">
          End time is before start time
        </p>
        <p className="text-sm text-muted-foreground">
          Saved as it is, this entry runs {fmt.duration(seconds)} long and ends the next day.
        </p>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" autoFocus onClick={onFix}>
          Fix the times
        </Button>
        <Button type="button" disabled={disabled} onClick={onConfirm}>
          Yes, it ends the next day
        </Button>
      </div>
    </div>
  );
}
