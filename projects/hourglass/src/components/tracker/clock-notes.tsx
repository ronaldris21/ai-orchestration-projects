import { cn } from "@/lib/utils";

/** Under clock fields: why a time the clocks skip can't be saved, or which of a doubled time will be. */
export function ClockNotes({ error, notes, className }: { error?: string | null; notes: readonly string[]; className?: string }) {
  if (!error && notes.length === 0) return null;
  return (
    <div data-testid="clock-notes" role={error ? "alert" : "status"} className={cn("text-xs", error ? "text-destructive" : "text-muted-foreground", className)}>
      {error ?? notes.map((note) => <p key={note}>{note}</p>)}
    </div>
  );
}
