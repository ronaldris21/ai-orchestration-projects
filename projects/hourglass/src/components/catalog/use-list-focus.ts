"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

type Rows = readonly { id: string }[];

/** `gone`: a row that has to leave. `back`: a row an Undo brings back. `from`: where focus was at the press. */
type Wanted = { gone?: string; back?: string; next?: string; from: Element | null; before: Rows; answered: boolean };

const menuOf = (id: string) => document.querySelector<HTMLElement>(`[data-item-id="${id}"] button[aria-label^="More actions"]`);

/** Whether the person has put focus somewhere else since the press. */
export const movedOn = (from: Element | null) => ![null, document.body, from].includes(document.activeElement);

/** Focuses the row's "More actions", or the row itself where there is none: a member has no actions to land on. */
export function focusRow(id: string) {
  const target = menuOf(id) ?? document.querySelector<HTMLElement>(`[data-item-id="${id}"]`);
  if (!target) return;
  if (!target.matches("button")) target.tabIndex = -1;
  target.focus();
}

/** Whether the list shows what the request waits for. A row an Undo brought back may be on another page. */
function arrived({ gone, back, before, answered }: Wanted, rows: Rows): boolean {
  const listed = (id: string) => rows.some((r) => r.id === id);
  if (gone) return !listed(gone);
  return listed(back!) || (answered && rows !== before);
}

/**
 * Where focus goes once a row has left a list or come back: the neighbor's menu, else the last row's, else `fallback`
 * (the search box). Only if the person has not moved focus themselves. Another `view` (filter or search) lists other
 * rows, so a request from before it is dropped.
 */
export function useListFocus(rows: Rows, view: string, fallback: RefObject<HTMLElement | null>) {
  const wanted = useRef<Wanted | null>(null);
  // An Undo is pressed later than the render that offered it, so it reads the rows from here.
  const latest = useRef(rows);
  const [answers, setAnswers] = useState(0);
  // Declared before the move below, so that it runs first.
  useEffect(() => void (wanted.current = null), [view]);

  useEffect(() => {
    latest.current = rows;
    const next = wanted.current;
    if (!next || !arrived(next, rows)) return;
    wanted.current = null;
    if (movedOn(next.from)) return;
    const ids = next.back ? [next.back] : [next.next, rows.at(-1)?.id];
    (ids.map((id) => id && menuOf(id)).find(Boolean) || fallback.current)?.focus();
  }, [rows, answers, fallback]);

  /** Call at the press. `cancel` takes the request back, unless a later press has asked since. */
  function ask(move: Pick<Wanted, "gone" | "back" | "next">) {
    const mine: Wanted = { ...move, from: document.activeElement, before: latest.current, answered: false };
    wanted.current = mine;
    return {
      cancel() {
        if (wanted.current === mine) wanted.current = null;
      },
      /** The server said yes: a row that is still not listed is on another page. */
      answered() {
        mine.answered = true;
        setAnswers((n) => n + 1);
      },
    };
  }

  function leaving(id: string) {
    const at = latest.current.findIndex((r) => r.id === id);
    // A row that is not listed (an Undo under another search) has no neighbor.
    return ask({ gone: id, next: at < 0 ? undefined : (latest.current[at + 1] ?? latest.current[at - 1])?.id });
  }

  /**
   * Runs an action that takes its row out of the list, unless the row `stays` (an archive or a restore under All, CLK-242
   * B02). A refusal or a lost answer takes the request back.
   */
  async function leave<T extends { ok: boolean }>(id: string, action: () => Promise<T>, stays = false): Promise<T> {
    const request = stays ? undefined : leaving(id);
    try {
      const r = await action();
      if (!r.ok) request?.cancel();
      return r;
    } catch (e) {
      request?.cancel();
      throw e;
    }
  }

  return { leaving, returning: (id: string) => ask({ back: id }), leave };
}

export type ListFocus = ReturnType<typeof useListFocus>;
