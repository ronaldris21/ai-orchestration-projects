"use client";

import { useMemo, useReducer } from "react";
import { continueEntryAction, deleteEntryAction, duplicateEntryAction, restoreEntryAction, updateEntryAction, type EntryEdit } from "@/app/(app)/tracker/entry-actions";
import { announceTimerChange, call } from "./call-action";
import { editsReducer, NO_EDITS } from "./entry-edits";
import { useEntryToasts } from "./entry-toasts";
import type { EntryView } from "./entry-row";

/** One edit of a row: what the row shows at once, and what the server is asked to save. */
export type RowChange = { view: Partial<EntryView>; server: EntryEdit };

export type RowActions = {
  change: (entry: EntryView, change: RowChange) => void;
  remove: (entry: EntryView) => void;
  duplicate: (entry: EntryView) => void;
  resume: (entry: EntryView) => void;
};

const UNDO_FAILED = "Couldn't undo the delete.";

/** The values `view` replaces, so a refused save can put them back. */
const before = (entry: EntryView, view: Partial<EntryView>): Partial<EntryView> => Object.fromEntries(Object.keys(view).map((k) => [k, entry[k as keyof EntryView]]));

/**
 * The entry list's edits and the row actions that make them. Every action shows its result before the server answers
 * and takes it back with a toast when the server refuses. Day and week totals follow because they are computed from the
 * edited entries.
 */
export function useEntryActions() {
  const [edits, dispatch] = useReducer(editsReducer, NO_EDITS);
  const { toasts, push, dismiss } = useEntryToasts();

  const actions = useMemo<RowActions>(() => {
    const fail = (text: string) => push({ kind: "error", text });
    return {
      change: async (entry, { view, server }) => {
        dispatch({ type: "patch", id: entry.id, patch: view, entry });
        const r = await call(() => updateEntryAction(entry.id, server));
        if (!r.ok) {
          dispatch({ type: "patch", id: entry.id, patch: before(entry, view) });
          return fail(r.error);
        }
        if (r.value.billable !== (view.billable ?? entry.billable)) dispatch({ type: "patch", id: entry.id, patch: { billable: r.value.billable } });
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
            else fail(r.code === "not_found" ? r.error : UNDO_FAILED);
          },
        });
        void deleted.then((r) => {
          if (r.ok) return;
          dismiss(key);
          dispatch({ type: "restore", id: entry.id });
          fail(r.error);
        });
      },

      duplicate: async (entry) => {
        const r = await call(() => duplicateEntryAction(entry.id));
        if (r.ok) dispatch({ type: "add", entry: r.value.entry, after: entry.id });
        else fail(r.error);
      },

      resume: async (entry) => {
        const r = await call(() => continueEntryAction(entry.id));
        if (r.ok) announceTimerChange();
        else fail(r.error);
      },
    };
  }, [push, dismiss]);

  return { edits, actions, toasts, dismiss };
}
