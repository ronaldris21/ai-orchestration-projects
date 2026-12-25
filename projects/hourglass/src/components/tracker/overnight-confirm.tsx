import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import { cn } from "@/lib/utils";

type Props = {
  seconds: number;
  onFix: () => void;
  onConfirm: () => void;
  disabled: boolean;
  /** Off, it hangs under the manual-entry bar as a card. On, it sits where it is placed, with no card of its own. */
  plain?: boolean;
};

/**
 * The question when the end is earlier than the start: fix the times, or save the entry as ending the next day. Asked by
 * the manual-entry bar and by an entry's time editor (CLK-432).
 */
export function OvernightConfirm({ seconds, onFix, onConfirm, disabled, plain = false }: Props) {
  const fmt = useFormat();
  return (
    <div
      role="group"
      aria-label="Confirm overnight entry"
      data-testid="overnight-confirm"
      onKeyDown={(e) => e.key === "Escape" && onFix()}
      className={cn(
        "flex flex-col gap-3 text-popover-foreground",
        plain ? "p-1" : "absolute top-full right-0 z-40 mt-2 w-[min(24rem,100%)] rounded-lg border bg-popover p-4 shadow-md",
      )}
    >
      <div className="flex flex-col gap-1">
        <p role="alert" className="text-sm font-medium text-destructive">
          End time is before start time
        </p>
        <p className="text-sm text-muted-foreground">
          Saved as it is, this entry runs {fmt.duration(seconds)} long and ends the next day.
        </p>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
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
