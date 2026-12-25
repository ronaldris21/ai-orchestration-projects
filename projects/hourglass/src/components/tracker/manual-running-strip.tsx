import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";

type Props = { elapsed: number; pending: boolean; canStop: boolean; onStop: () => void };

/** Under the manual-mode row while a timer runs: its elapsed time and a Stop button, so stopping doesn't need a mode switch. */
export function ManualRunningStrip({ elapsed, pending, canStop, onStop }: Props) {
  const fmt = useFormat();
  return (
    <div data-testid="timer-running-strip" className="mt-2 flex flex-wrap items-center gap-3 rounded-lg border bg-card p-2 pl-3 shadow-xs">
      <p className="flex-1 text-sm text-muted-foreground">Timer running</p>
      <div className="ml-auto flex items-center gap-2">
        <span data-testid="timer-elapsed" aria-label={`Elapsed ${fmt.durationExact(elapsed)}`} className="min-w-20 px-2 text-right text-xl font-semibold tabular-nums" suppressHydrationWarning>
          {fmt.durationExact(elapsed)}
        </span>
        <Button size="lg" pending={pending} disabled={!canStop} onClick={onStop} className="w-24">
          <span aria-hidden className="size-2 rounded-full bg-primary-foreground" />
          Stop
        </Button>
      </div>
    </div>
  );
}
