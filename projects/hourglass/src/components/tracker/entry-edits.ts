import type { EntryView } from "./entry-row";

/**
 * What the user has done to the list in this tab, shown before the server confirms it and kept after, so a page of
 * older entries (which no refresh reloads) shows the same: field changes, entries taken out, and entries added.
 */
export type Edits = {
  patched: Readonly<Record<string, Partial<EntryView>>>;
  /** Each patched entry as it was first seen, so one the server's list no longer holds (moved out of its range) stays on screen. */
  seen: Readonly<Record<string, EntryView>>;
  removed: readonly string[];
  added: readonly { entry: EntryView; after: string }[];
};

export const NO_EDITS: Edits = { patched: {}, seen: {}, removed: [], added: [] };

export type EditAction =
  | { type: "patch"; id: string; patch: Partial<EntryView>; entry?: EntryView }
  | { type: "remove"; id: string }
  | { type: "restore"; id: string }
  | { type: "add"; entry: EntryView; after: string };

export function editsReducer(state: Edits, action: EditAction): Edits {
  switch (action.type) {
    case "patch":
      return {
        ...state,
        patched: { ...state.patched, [action.id]: { ...state.patched[action.id], ...action.patch } },
        seen: action.entry && !state.seen[action.id] ? { ...state.seen, [action.id]: action.entry } : state.seen,
      };
    case "remove":
      return state.removed.includes(action.id) ? state : { ...state, removed: [...state.removed, action.id] };
    case "restore":
      return { ...state, removed: state.removed.filter((id) => id !== action.id) };
    case "add":
      return { ...state, added: [...state.added, { entry: action.entry, after: action.after }] };
  }
}

/**
 * One list keyed by entry id: `entries` (the server's first page, then older pages) without repeats, the first copy of an
 * id winning, with the edits on top. An entry nobody edited is returned as the same object, so memoized rows stay still.
 * An edited entry the server's list no longer holds (its date moved out of the loaded range) is kept from `seen`.
 */
export function applyEdits(entries: readonly EntryView[], edits: Edits): EntryView[] {
  const listed = new Set<string>();
  const unique = entries.filter((e) => !listed.has(e.id) && listed.add(e.id));
  const pending = edits.added.filter((a) => !listed.has(a.entry.id));
  const moved = Object.values(edits.seen).filter((e) => !listed.has(e.id) && !pending.some((a) => a.entry.id === e.id));
  const show = (e: EntryView): EntryView[] => {
    if (edits.removed.includes(e.id)) return [];
    const patch = edits.patched[e.id];
    return [patch ? { ...e, ...patch } : e];
  };
  const out = unique.flatMap((e) => [...show(e), ...pending.filter((a) => a.after === e.id).flatMap((a) => show(a.entry))]);
  return [...out, ...pending.filter((a) => !listed.has(a.after)).flatMap((a) => show(a.entry)), ...moved.flatMap(show)];
}
