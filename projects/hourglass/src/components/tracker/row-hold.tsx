"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Edits } from "./entry-edits";
import type { EntryView } from "./entry-row";

/**
 * A row with something open in it (an editor, a picker, a question) stays where it is until that closes (CLK-413). A list
 * that moved it to another day would mount a new row, and what was typed would be gone.
 */

/** Says that something is open in this row, and returns how to take that back. Null where no list moves rows. */
const RowHold = createContext<(() => () => void) | null>(null);

export function useRowHold(open: boolean) {
  const hold = useContext(RowHold);
  useEffect(() => (open ? hold?.() : undefined), [open, hold]);
}

/** A row the list can hold. */
export function HoldableRow({ id, hold, children }: { id: string; hold: (id: string) => () => void; children: React.ReactNode }) {
  const holdThis = useCallback(() => hold(id), [hold, id]);
  return <RowHold.Provider value={holdThis}>{children}</RowHold.Provider>;
}

/**
 * A held row: the start it is listed under (`at`), the entry as it was then (shown if the list loses it), and how many
 * things are open in it.
 */
export type Held = Readonly<Record<string, { at: Date; entry: EntryView; workspaceId: string; open: number }>>;

const NONE: ReadonlyMap<string, EntryView> = new Map();

/** True while the list has every held row under the start it is held at: nothing to move, and nothing to group again. */
function inPlace(entries: EntryView[], held: ReadonlyMap<string, Held[string]>): boolean {
  let found = 0;
  for (const e of entries) {
    const at = held.get(e.id)?.at;
    if (!at) continue;
    if (at.getTime() !== e.startedAt.getTime()) return false;
    found++;
  }
  return found === held.size;
}

/**
 * `entries` for grouping, with each held row where it was: under the start it was listed with, and still there when the list no
 * longer has it (deleted or moved out of the loaded days elsewhere; not one this tab `removed`). `current` has what each
 * held row shows: the newest entry the list holds, so that an editor goes on following it.
 */
export function placeHeld(entries: EntryView[], held: Held, workspaceId: string, removed: readonly string[]) {
  const mine = new Map(Object.entries(held).filter(([, h]) => h.workspaceId === workspaceId));
  if (inPlace(entries, mine)) return { placed: entries, current: NONE };
  const current = new Map<string, EntryView>();
  const placed = entries.map((e) => {
    const was = mine.get(e.id);
    if (!was) return e;
    current.set(e.id, e);
    return { ...e, startedAt: was.at };
  });
  for (const [id, { at, entry }] of mine) {
    if (current.has(id) || removed.includes(id)) continue;
    current.set(id, entry);
    placed.push({ ...entry, startedAt: at });
  }
  return { placed, current };
}

/**
 * Held rows with what this tab learnt of their entries since they were held, for a row the list lost: the times a refused
 * save answered with (CLK-422).
 */
export function withPatches(held: Held, patched: Edits["patched"]): Held {
  return Object.fromEntries(Object.entries(held).map(([id, h]) => [id, patched[id] ? { ...h, entry: { ...h.entry, ...patched[id] } } : h]));
}

/** `placeHeld` over the list on screen, with the function its rows hold themselves with. */
export function useHeldRows(entries: EntryView[], workspaceId: string, { removed, patched }: Edits) {
  const [held, setHeld] = useState<Held>({});
  const known = useMemo(() => withPatches(held, patched), [held, patched]);
  const rows = useMemo(() => placeHeld(entries, known, workspaceId, removed), [entries, known, workspaceId, removed]);
  const latest = useRef({ rows, workspaceId });
  useEffect(() => {
    latest.current = { rows, workspaceId };
  });

  const hold = useCallback((id: string) => {
    const { rows: shown, workspaceId: of } = latest.current;
    // Where the row is on screen now: one editor can close and the next open in one go (Enter, then a question).
    const listed = shown.placed.find((e) => e.id === id);
    if (!listed) return () => {};
    const entry = shown.current.get(id) ?? listed;
    setHeld((h) => ({ ...h, [id]: { at: h[id]?.at ?? listed.startedAt, entry: h[id]?.entry ?? entry, workspaceId: of, open: (h[id]?.open ?? 0) + 1 } }));
    return () =>
      setHeld((h) => {
        const was = h[id];
        if (!was) return h;
        if (was.open > 1) return { ...h, [id]: { ...was, open: was.open - 1 } };
        const rest = { ...h };
        delete rest[id];
        return rest;
      });
  }, []);

  return { ...rows, hold };
}
