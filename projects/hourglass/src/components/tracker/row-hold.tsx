"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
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

/** A held row as it was when the first thing was opened in it, and how many are open. */
export type Held = Readonly<Record<string, { entry: EntryView; workspaceId: string; open: number }>>;

const NONE: ReadonlyMap<string, EntryView> = new Map();

/**
 * `entries` for grouping, with each held row where it was: under the start it had then, and still there when the list no
 * longer has it (deleted or moved out of the loaded days elsewhere; not one this tab `removed`). `current` has what each
 * held row shows: the newest entry the list holds, so that an editor goes on following it.
 */
export function placeHeld(entries: EntryView[], held: Held, workspaceId: string, removed: readonly string[]) {
  const mine = new Map(Object.entries(held).filter(([, h]) => h.workspaceId === workspaceId));
  if (mine.size === 0) return { placed: entries, current: NONE };
  const current = new Map<string, EntryView>();
  const placed = entries.map((e) => {
    const was = mine.get(e.id);
    if (!was) return e;
    current.set(e.id, e);
    return { ...e, startedAt: was.entry.startedAt };
  });
  for (const [id, { entry }] of mine) {
    if (current.has(id) || removed.includes(id)) continue;
    current.set(id, entry);
    placed.push(entry);
  }
  return { placed, current };
}

/** `placeHeld` over the list on screen, with the function its rows hold themselves with. */
export function useHeldRows(entries: EntryView[], workspaceId: string, removed: readonly string[]) {
  const [held, setHeld] = useState<Held>({});
  const rows = useMemo(() => placeHeld(entries, held, workspaceId, removed), [entries, held, workspaceId, removed]);
  const latest = useRef({ rows, workspaceId });
  useEffect(() => {
    latest.current = { rows, workspaceId };
  });

  const hold = useCallback((id: string) => {
    const { rows: shown, workspaceId: of } = latest.current;
    const entry = shown.current.get(id) ?? shown.placed.find((e) => e.id === id);
    if (entry) setHeld((h) => ({ ...h, [id]: { entry: h[id]?.entry ?? entry, workspaceId: of, open: (h[id]?.open ?? 0) + 1 } }));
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
