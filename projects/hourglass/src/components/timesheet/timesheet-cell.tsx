"use client";

import { Check, LoaderCircle } from "lucide-react";
import { useId, useRef } from "react";
import { EntryConfirm } from "@/components/tracker/entry-confirm";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { MAX_CELL_TEXT, type CellEntry, type CellPosition } from "@/lib/timesheet/cells";
import { useCellSave, type CellNotice, type CellSlot, type CellStatus } from "./use-cell-save";

/** False while the user has unsaved typing in another cell: moving the focus would save it half typed. */
const mayTakeFocusFrom = (own: HTMLInputElement | null): boolean => {
  const at = document.activeElement;
  return !(at instanceof HTMLInputElement && at !== own && at.dataset.unsaved !== undefined);
};

type Props = CellSlot & {
  entries: CellEntry[];
  label: string;
  position: CellPosition;
  onDeleted: (undoToken: string) => void;
  /** Moves to another cell for the key, unless `leave` says this one has to be dealt with first. */
  onKey: (e: React.KeyboardEvent<HTMLInputElement>, at: CellPosition, leave: () => boolean) => boolean;
};

/** Marks a cell's input with its place, so the grid can move the focus to it. */
export const cellId = ({ row, col }: CellPosition) => `${row}-${col}`;

/** One day of one project: a text field that saves when it is left, with the save's state inside it. */
export function TimesheetCell({ label, position, onKey, ...slot }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const cell = useCellSave({ ...slot, mayTakeFocus: () => mayTakeFocusFrom(input.current) });
  const messageId = useId();
  const error = cell.notice?.kind === "error";

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") return cell.revert();
    if (onKey(e, position, cell.commit)) return e.preventDefault();
    // Enter on the last row has nowhere to go: it saves where it is.
    if (e.key === "Enter") cell.commit();
  };

  return (
    <div className="relative">
      <input
        ref={input}
        data-cell={cellId(position)}
        data-unsaved={cell.unsaved || undefined}
        aria-label={label}
        aria-invalid={error || undefined}
        aria-describedby={error ? messageId : undefined}
        aria-busy={cell.status === "saving" || undefined}
        readOnly={cell.status === "saving"}
        autoComplete="off"
        maxLength={MAX_CELL_TEXT}
        value={cell.text}
        onChange={(e) => cell.type(e.target.value)}
        onFocus={(e) => {
          e.target.select();
          cell.focus();
        }}
        // A click would drop the selection the focus just made, so typing would add to the old value.
        onMouseUp={(e) => e.preventDefault()}
        onBlur={() => cell.notice?.kind !== "ask" && cell.commit()}
        onKeyDown={onKeyDown}
        // Wide enough for h:mm:ss with two hour digits; the save mark may brush the end of such a value while it shows.
        className="h-8 w-full min-w-23 rounded-md border border-input bg-card px-2 text-center text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-invalid:border-destructive"
      />
      <CellStatusMark status={cell.status} />
      <CellMessage cell={cell} input={input} id={messageId} label={label} />
    </div>
  );
}

type MessageProps = { cell: ReturnType<typeof useCellSave>; input: React.RefObject<HTMLInputElement | null>; id: string; label: string };

/** What the cell has to say: a popover over it, and for a closed error the text its mark is described by. */
function CellMessage({ cell, input, id, label }: MessageProps) {
  const { notice, open } = cell;
  const asking = notice?.kind === "ask";
  return (
    <>
      {notice?.kind === "error" && !open && (
        <span id={id} className="sr-only">
          {notice.message}
        </span>
      )}
      <Popover
        open={open}
        onOpenChange={(next, { reason, event }) => {
          // A click in the cell itself is not a click away from its message.
          if (next || (reason === "outside-press" && event.target === input.current)) return;
          if (asking) cell.revert();
          else cell.dismiss();
        }}
      >
        {/* Above the cell, so it never covers the one below that is typed next. */}
        <PopoverContent anchor={input} side="top" align="center" className="w-80 p-3 whitespace-normal" initialFocus={notice?.kind === "ask" && notice.takeFocus} finalFocus={false} aria-label={label}>
          {notice && (
            <Notice
              notice={notice}
              id={id}
              onBack={() => {
                cell.revert();
                // The question can close by itself (CLK-372) while the next cell is half typed.
                if (mayTakeFocusFrom(input.current)) input.current?.focus();
              }}
              onConfirm={() => {
                cell.commit(true);
                input.current?.focus();
              }}
            />
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}

function CellStatusMark({ status }: { status: CellStatus }) {
  if (status === "idle") return null;
  return (
    <span data-testid={`cell-${status}`} role="status" className="pointer-events-none absolute top-1/2 right-1 -translate-y-1/2">
      {status === "saving" ? <LoaderCircle className="size-3.5 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden /> : <Check className="size-3.5 text-success" aria-hidden />}
      <span className="sr-only">{status === "saving" ? "Saving" : "Saved"}</span>
    </span>
  );
}

type NoticeProps = { notice: CellNotice; id: string; onBack: () => void; onConfirm: () => void };

function Notice({ notice, id, onBack, onConfirm }: NoticeProps) {
  if (notice.kind === "ask") {
    return <EntryConfirm plain takeFocus={notice.takeFocus} concerns={notice.concerns} disabled={false} confirmLabel="Save anyway" backLabel="Cancel" onFix={onBack} onConfirm={onConfirm} />;
  }
  return (
    <p id={id} role="alert" data-testid="timesheet-cell-error" className="text-sm text-destructive">
      {notice.message}
    </p>
  );
}
