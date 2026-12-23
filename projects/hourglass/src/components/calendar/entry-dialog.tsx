"use client";

import { Square, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { EntryRow } from "@/components/tracker/entry-row";
import type { RowActions } from "@/components/tracker/use-entry-actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { RunningRow } from "./running-row";
import { isFinished, type CalendarEntry } from "./types";
import type { RunningActions } from "./use-running-actions";

type Props = {
  entry: CalendarEntry | null;
  timeZone: string;
  now: Date;
  serverNow: () => number;
  actions: RowActions;
  running: RunningActions;
  onClose: () => void;
};

/**
 * Edits one entry with the tracker's own row: the description, project, tags, billable mark, times and duration are the
 * same editors that save through the same actions, so a rule added to the row (like CLK-219's overlap question) applies
 * here too. The running timer gets its own row (no end), Stop and a way to the tracker.
 */
export function EntryDialog({ entry, ...rest }: Props) {
  return (
    <Dialog open={entry !== null} onOpenChange={(open) => !open && rest.onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-3xl overflow-y-auto">
        <DialogTitle>Edit entry</DialogTitle>
        {entry && <Body key={entry.id} entry={entry} {...rest} />}
      </DialogContent>
    </Dialog>
  );
}

function Body({ entry, timeZone, now, serverNow, actions, running, onClose }: Props & { entry: CalendarEntry }) {
  const finished = isFinished(entry);
  return (
    <>
      {finished ? (
        <ul className="@container rounded-lg border bg-card">
          <EntryRow entry={entry} timeZone={timeZone} actions={actions} showActions={false} />
        </ul>
      ) : (
        <RunningRow entry={entry} timeZone={timeZone} now={now} serverNow={serverNow} actions={running} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="destructive"
          onClick={() => {
            actions.remove(entry);
            onClose();
          }}
        >
          <Trash2 data-icon="inline-start" />
          Delete
        </Button>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {!finished && (
            <Link href="/tracker" className={cn(buttonVariants({ variant: "ghost" }))}>
              Open in tracker
            </Link>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            Done
          </Button>
          {!finished && <StopButton onStop={async () => (await running.stop(entry.id)) && onClose()} />}
        </div>
      </div>
    </>
  );
}

function StopButton({ onStop }: { onStop: () => Promise<unknown> }) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      pending={pending}
      onClick={async () => {
        setPending(true);
        await onStop();
        setPending(false);
      }}
    >
      <Square data-icon="inline-start" />
      Stop timer
    </Button>
  );
}
