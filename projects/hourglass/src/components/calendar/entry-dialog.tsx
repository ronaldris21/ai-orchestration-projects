"use client";

import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { EntryRow, type EntryView } from "@/components/tracker/entry-row";
import type { RowActions } from "@/components/tracker/use-entry-actions";

type Props = { entry: EntryView | null; timeZone: string; actions: RowActions; onClose: () => void };

/**
 * Edits one entry with the tracker's own row: the description, project, tags, billable mark, times and duration are the
 * same editors that save through the same actions, so a rule added to the row (like CLK-219's overlap question) applies here too.
 */
export function EntryDialog({ entry, timeZone, actions, onClose }: Props) {
  return (
    <Dialog open={entry !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-3xl overflow-y-auto">
        <DialogTitle>Edit entry</DialogTitle>
        {entry && (
          <>
            <ul className="@container rounded-lg border bg-card">
              <EntryRow entry={entry} timeZone={timeZone} actions={actions} showActions={false} />
            </ul>
            <div className="flex items-center justify-between gap-2">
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
              <Button type="button" variant="outline" onClick={onClose}>
                Done
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
