"use client";

import { useEffect, useRef, useState } from "react";
import { fromConcernsWire } from "@/app/(app)/tracker/concerns-wire";
import { saveCellAction } from "@/app/(app)/timesheet/actions";
import { call } from "@/components/tracker/call-action";
import { useFormat } from "@/lib/format/provider";
import type { Concerns } from "@/lib/time";
import { cellSeconds, cellText, planCellEdit, type CellEntry } from "@/lib/timesheet/cells";

/** What a cell has to say under itself: why it did not save, or the question to answer before it does. */
export type CellNotice = { kind: "error"; message: string } | { kind: "ask"; concerns: Concerns; takeFocus: boolean };
export type CellStatus = "idle" | "saving" | "saved";

/** `memberId` is set on a teammate's week. */
export type CellSlot = { date: string; projectId: string | null; memberId?: string };

const SAVED_MARK_MS = 2000;

type Args = CellSlot & {
  entries: CellEntry[];
  onDeleted: (undoToken: string) => void;
  /** Asked when a question arrives: whether it may take the focus from where the user is now. */
  mayTakeFocus: () => boolean;
};

/** One cell's typed value and its save: the value is shown until the cell holds something else, then the cell is. */
export function useCellSave({ date, projectId, memberId, entries, onDeleted, mayTakeFocus }: Args) {
  const [draft, setDraft] = useState<{ text: string; base: string } | null>(null);
  const [status, setStatus] = useState<CellStatus>("idle");
  const [notice, setNotice] = useState<CellNotice | null>(null);
  /** A message the user closed: it still marks the value it is about, and comes back with the focus. */
  const [hidden, setHidden] = useState(false);
  const busy = useRef(false);
  const format = useFormat();
  const saved = cellText(entries, format);
  const version = entries.map((e) => `${e.id}:${e.seconds}`).join();
  // The cell's entries changed under what was typed: it is dropped, with a question or a closed message about it.
  if (draft && draft.base !== version) {
    setDraft(null);
    if (notice?.kind === "ask" || hidden) setNotice(null);
  }

  useEffect(() => {
    if (status !== "saved") return;
    const t = setTimeout(() => setStatus("idle"), SAVED_MARK_MS);
    return () => clearTimeout(t);
  }, [status]);

  const raise = (next: CellNotice) => {
    setHidden(false);
    setNotice(next);
  };

  /** Puts the saved value back. A save that is on its way is left alone: its answer still needs what was typed. */
  const revert = () => {
    if (busy.current) return;
    setDraft(null);
    setNotice(null);
  };

  const send = async (value: string, confirmed: boolean) => {
    busy.current = true;
    setStatus("saving");
    const seen = { ids: entries.map((e) => e.id), seconds: cellSeconds(entries) };
    const r = await call(() => saveCellAction({ date, projectId, memberId, value, seen, confirmed }));
    busy.current = false;
    setStatus(r.ok ? "saved" : "idle");
    if (r.ok) {
      if (r.value.undoToken) onDeleted(r.value.undoToken);
    } else if (r.code === "confirm") raise({ kind: "ask", concerns: fromConcernsWire(r.concerns), takeFocus: mayTakeFocus() });
    else raise({ kind: "error", message: r.error });
  };

  /**
   * Saves what was typed, if anything was. False when the rules refuse the value: that is answered here, without a
   * request, and the focus should stay.
   */
  const commit = (confirmed = false): boolean => {
    if (busy.current || draft === null) return true;
    const plan = planCellEdit(entries, draft.text, format);
    if (plan.kind === "invalid") {
      // Already said: leaving the cell again must not reopen a message the user closed.
      if (notice?.kind !== "error") raise({ kind: "error", message: plan.message });
      return false;
    }
    setNotice(null);
    if (plan.kind === "refuse") {
      setDraft(null);
      raise({ kind: "error", message: plan.message });
      return false;
    }
    if (draft.text === saved || plan.kind === "none") setDraft(null);
    else void send(draft.text, confirmed);
    return true;
  };

  return {
    text: draft ? draft.text : saved,
    unsaved: draft !== null,
    type: (text: string) => {
      setDraft({ text, base: version });
      if (notice?.kind === "error") setNotice(null);
    },
    status,
    notice,
    open: notice !== null && !hidden,
    /** Closes the popover. A value that didn't save keeps its message, so the cell keeps its mark. */
    dismiss: () => (draft && notice?.kind === "error" ? setHidden(true) : setNotice(null)),
    /** On focus: a closed message comes back, and a question is asked again when the cell is next left. */
    focus: () => (notice?.kind === "ask" ? setNotice(null) : setHidden(false)),
    revert,
    commit,
  };
}
