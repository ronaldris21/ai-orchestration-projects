import type { EntryView } from "./entry-row";
import { tagChange } from "./picker-options";

/**
 * What the user has done to the list in this tab, shown before the server confirms it: field changes, entries taken out,
 * and entries added. A list that reads itself again (the tracker's) forgets the changes and additions its read holds.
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
  | { type: "add"; entry: EntryView; after: string }
  | { type: "revert"; id: string; view: Partial<EntryView>; had?: EntryView["tags"] }
  | ListRead;

/** A read of the list from `since` on is on screen; `asked` is the edits as they were when it was asked for. */
type ListRead = { type: "read"; asked: Edits; entries: readonly EntryView[]; since: Date };

/**
 * What was saved when the read was asked for is in it, so those edits are forgotten (CLK-413), and a row it no longer
 * holds is gone. Kept: a row changed again since, and one moved to before `since`, which the read does not reach.
 */
function forget(state: Edits, { asked, entries, since }: ListRead): Edits {
  if (Object.keys(asked.patched).length === 0 && asked.added.length === 0) return state;
  const listed = new Set(entries.map((e) => e.id));
  const movedOut = (id: string, startedAt: Date | undefined) => !listed.has(id) && startedAt !== undefined && startedAt < since;
  const patched = { ...state.patched };
  const seen = { ...state.seen };
  for (const id in asked.patched) {
    if (patched[id] !== asked.patched[id] || movedOut(id, patched[id]?.startedAt ?? seen[id]?.startedAt)) continue;
    delete patched[id];
    delete seen[id];
  }
  const added = state.added.filter((a) => !asked.added.includes(a) || movedOut(a.entry.id, a.entry.startedAt));
  return { ...state, patched, seen, added };
}

type Tags = EntryView["tags"];

/**
 * The row's tags with a refused pick undone: without what it added (`had` to `picked`), with what it removed, so another
 * pick's tags stay (CLK-433). Undefined when that is what the row started with: the list's show.
 */
function tagsLeft(shown: Tags, had: Tags, picked: Tags, first: Tags | undefined): Tags | undefined {
  const { add, remove } = tagChange(had, picked);
  const left = [...shown.filter((t) => !add.includes(t.id) && !remove.includes(t.id)), ...had.filter((t) => remove.includes(t.id))];
  const own = first && tagChange(first, left);
  return own && own.add.length + own.remove.length === 0 ? undefined : left;
}

/**
 * A refused save takes back its own values, leaving the list's to show. A value written again since stays. With nothing of
 * its own left, the row is no longer kept when the list lets it go.
 */
function revert(state: Edits, id: string, view: Partial<EntryView>, had: Tags | undefined): Edits {
  const own = { ...state.patched[id] };
  if (own.tags && view.tags) own.tags = tagsLeft(own.tags, had ?? view.tags, view.tags, state.seen[id]?.tags);
  const left = Object.entries(own).filter(([key, value]) => value !== undefined && value !== view[key as keyof EntryView]);
  const patched = { ...state.patched, [id]: Object.fromEntries(left) };
  if (left.length > 0) return { ...state, patched };
  const seen = { ...state.seen };
  delete patched[id];
  delete seen[id];
  return { ...state, patched, seen };
}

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
    case "revert":
      return revert(state, action.id, action.view, action.had);
    case "read":
      return forget(state, action);
  }
}

/**
 * One list keyed by entry id: `entries` (the list on screen: the server's page, or the browser's read of it) without
 * repeats, the first copy of an id winning, with the edits on top. An entry nobody edited is returned as the same object, so memoized rows stay still.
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
