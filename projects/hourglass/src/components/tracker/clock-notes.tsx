/** Under clock fields: why a time the clocks skip can't be saved, or which of a doubled time will be. */
export function ClockNotes({ error, notes, className }: { error?: string | null; notes: readonly string[]; className?: string }) {
  if (!error && notes.length === 0) return null;
  return (
    <div data-testid="clock-notes" className={className}>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {!error && notes.map((note) => (
        <p key={note} role="status" className="text-xs text-muted-foreground">
          {note}
        </p>
      ))}
    </div>
  );
}
