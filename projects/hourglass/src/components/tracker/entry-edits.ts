import type { EntryView } from "./entry-row";

/**
 * What the user has done to the list in this tab, shown before the server confirms it and kept after, so a page of
 * older entries (which no refresh reloads) shows the same: field changes, entries taken out, and entries added.
 */
export type Edits = {
  patched: Readonly<Record<string, Partial<EntryView>>>;
  removed: readonly string[];
  added: readonly { entry: EntryView; after: string }[];
};

export const NO_EDITS: Edits = { patched: {}, removed: [], added: [] };

export type EditAction =
  | { type: "patch"; id: string; patch: Partial<EntryView> }
  | { type: "remove"; id: string }
  | { type: "restore"; id: string }
  | { type: "add"; entry: EntryView; after: string };

export function editsReducer(state: Edits, action: EditAction): Edits {
  switch (action.type) {
    case "patch":
      return { ...state, patched: { ...state.patched, [action.id]: { ...state.patched[action.id], ...action.patch } } };
    case "remove":
      return state.removed.includes(action.id) ? state : { ...state, removed: [...state.removed, action.id] };
    case "restore":
      return { ...state, removed: state.removed.filter((id) => id !== action.id) };
    case "add":
      return { ...state, added: [...state.added, { entry: action.entry, after: action.after }] };
  }
}

/** `entries` with the edits on top. An entry nobody edited is returned as the same object, so memoized rows stay still. */
export function applyEdits(entries: readonly EntryView[], edits: Edits): EntryView[] {
  const listed = new Set(entries.map((e) => e.id));
  const pending = edits.added.filter((a) => !listed.has(a.entry.id));
  const show = (e: EntryView): EntryView[] => {
    if (edits.removed.includes(e.id)) return [];
    const patch = edits.patched[e.id];
    return [patch ? { ...e, ...patch } : e];
  };
  const out = entries.flatMap((e) => [...show(e), ...pending.filter((a) => a.after === e.id).flatMap((a) => show(a.entry))]);
  return [...out, ...pending.filter((a) => !listed.has(a.after)).flatMap((a) => show(a.entry))];
}
