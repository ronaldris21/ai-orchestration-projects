"use client";

import { type Dispatch, useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { fromConcernsWire } from "@/app/(app)/tracker/concerns-wire";
import { continueEntryAction, deleteEntryAction, duplicateEntryAction, restoreEntryAction, updateEntryAction, type EntryEdit } from "@/app/(app)/tracker/entry-actions";
import { type Concerns, spanView } from "@/lib/time";
import type { ShownTimes } from "@/server/time-entries";
import { announceTimerChange, call } from "./call-action";
import { type EditAction, editsReducer, NO_EDITS } from "./entry-edits";
import { useEntryToasts } from "./entry-toasts";
import type { EntryView } from "./entry-row";

/**
 * One edit of a row: what the row shows at once, and what the server is asked to save. `typed` is text whose editor has
 * closed by the time the server answers: a conflict repeats it, so that it is not lost.
 */
export type RowChange = { view: Partial<EntryView>; server: EntryEdit; typed?: string };

/**
 * `change` and `duplicate` answer the overlap question (CLK-219): the concerns when the server wants a yes first (nothing
 * was saved; call again with `confirmed`), null when the write was saved or refused with a toast.
 */
export type RowActions = {
  change: (entry: EntryView, change: RowChange, confirmed?: boolean, onRefused?: () => void) => Promise<Concerns | null>;
  remove: (entry: Pick<EntryView, "id">) => void;
  duplicate: (entry: EntryView, confirmed?: boolean) => Promise<Concerns | null>;
  resume: (entry: EntryView) => void;
};

const UNDO_FAILED = "Couldn't undo the delete.";

/** The values `view` replaces, so a refused save can put them back. */
export const before = (entry: Partial<Record<keyof EntryView, unknown>>, view: Partial<EntryView>): Partial<EntryView> => Object.fromEntries(Object.keys(view).map((k) => [k, entry[k as keyof EntryView]]));

const changesTimes = ({ startAt, endAt }: EntryEdit) => startAt !== undefined || endAt !== undefined;

/**
 * What a refused `change` does to its row, and the text that tells it. A row on screen holds itself while an editor is open
 * (CLK-413), so it takes the times the entry has now at once. No `entry` with them: that is for this tab's own edits, and
 * keeps on screen a row the list no longer has.
 */
function refused(dispatch: Dispatch<EditAction>, entry: EntryView, { view, server, typed }: RowChange, r: { error: string; current?: ShownTimes }): string {
  if (!changesTimes(server)) dispatch({ type: "revert", id: entry.id, view, had: entry.tags });
  const { current } = r;
  if (current?.endAt) dispatch({ type: "patch", id: entry.id, patch: spanView(current.startAt, current.endAt) });
  return current && typed !== undefined ? `${r.error} You typed "${typed}".` : r.error;
}

/**
 * The entry list's edits and the row actions that make them. Every action shows its result before the server answers
 * and takes it back with a toast when the server refuses; a change of start or end waits for the answer instead, because
 * the server may ask first. Each such change says which times the row showed; when the entry has others by now, the row
 * takes them and nothing is saved (CLK-422). Day and week totals follow because they are computed from the edited entries.
 */
export function useEntryActions() {
  const [edits, dispatch] = useReducer(editsReducer, NO_EDITS);
  const { toasts, push, dismiss } = useEntryToasts();

  const patch = useCallback((id: string, view: Partial<EntryView>) => dispatch({ type: "patch", id, patch: view }), []);

  const latest = useRef(edits);
  useEffect(() => {
    latest.current = edits;
  });
  /** Call as a read of the list is asked for, and what it returns once that read is on screen. */
  const readAsked = useCallback(() => {
    const asked = latest.current;
    return (entries: readonly EntryView[], since: Date) => dispatch({ type: "read", asked, entries, since });
  }, []);

  const actions = useMemo<RowActions>(() => {
    const fail = (text: string) => push({ kind: "error", text });
    return {
      change: async (entry, { view, server, typed }, confirmed = false, onRefused) => {
        const timed = changesTimes(server);
        if (!timed) dispatch({ type: "patch", id: entry.id, patch: view, entry });
        const expected = { startAt: entry.startedAt.toISOString(), endAt: entry.endedAt.toISOString() };
        const r = await call(() => updateEntryAction(entry.id, timed ? { ...server, confirmed, expected } : server));
        if (!r.ok) {
          if (r.code === "confirm") return fromConcernsWire(r.concerns);
          fail(refused(dispatch, entry, { view, server, typed }, r));
          onRefused?.();
          return null;
        }
        if (timed) dispatch({ type: "patch", id: entry.id, patch: view, entry });
        if (r.value.billable !== (view.billable ?? entry.billable)) dispatch({ type: "patch", id: entry.id, patch: { billable: r.value.billable } });
        return null;
      },

      remove: (entry) => {
        dispatch({ type: "remove", id: entry.id });
        const deleted = call(() => deleteEntryAction(entry.id));
        const key = push({
          kind: "info",
          text: "Entry deleted.",
          undo: async () => {
            const gone = await deleted;
            if (!gone.ok) return;
            const r = await call(() => restoreEntryAction(gone.value.undoToken));
            if (r.ok) dispatch({ type: "restore", id: entry.id });
            else fail(r.code === "not_found" || r.code === "other_workspace" ? r.error : UNDO_FAILED);
          },
        });
        void deleted.then((r) => {
          if (r.ok) return;
          dismiss(key);
          dispatch({ type: "restore", id: entry.id });
          fail(r.error);
        });
      },

      duplicate: async (entry, confirmed = false) => {
        const r = await call(() => duplicateEntryAction(entry.id, confirmed));
        if (r.ok) dispatch({ type: "add", entry: r.value.entry, after: entry.id });
        else if (r.code === "confirm") return fromConcernsWire(r.concerns);
        else fail(r.error);
        return null;
      },

      resume: async (entry) => {
        const r = await call(() => continueEntryAction(entry.id));
        if (r.ok) announceTimerChange();
        else fail(r.error);
      },
    };
  }, [push, dismiss]);

  return { edits, actions, toasts, dismiss, patch, notify: push, readAsked };
}
