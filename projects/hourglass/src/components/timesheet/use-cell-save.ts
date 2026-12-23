"use client";

import { useEffect, useRef, useState } from "react";
import { fromConcernsWire } from "@/app/(app)/tracker/concerns-wire";
import { saveCellAction } from "@/app/(app)/timesheet/actions";
import { call } from "@/components/tracker/call-action";
import type { Concerns } from "@/lib/time";
import { cellSeconds, cellText, planCellEdit, type CellEntry } from "@/lib/timesheet/cells";

/** What a cell has to say under itself: why it did not save, or the question to answer before it does. */
export type CellNotice = { kind: "error"; message: string } | { kind: "ask"; concerns: Concerns; takeFocus: boolean };
export type CellStatus = "idle" | "saving" | "saved";

export type CellSlot = { date: string; projectId: string | null };

const SAVED_MARK_MS = 2000;

type Args = CellSlot & {
  entries: CellEntry[];
  onDeleted: (undoToken: string) => void;
  /** Asked when a question arrives: whether it may take the focus from where the user is now. */
  mayTakeFocus: () => boolean;
};

/** One cell's typed value and its save: the value is shown until the cell holds something else, then the cell is. */
export function useCellSave({ date, projectId, entries, onDeleted, mayTakeFocus }: Args) {
  const [draft, setDraft] = useState<{ text: string; base: string } | null>(null);
  const [status, setStatus] = useState<CellStatus>("idle");
  const [notice, setNotice] = useState<CellNotice | null>(null);
  const busy = useRef(false);
  const saved = cellText(entries);
  const version = entries.map((e) => `${e.id}:${e.seconds}`).join();
  if (draft && draft.base !== version) setDraft(null);

  useEffect(() => {
    if (status !== "saved") return;
    const t = setTimeout(() => setStatus("idle"), SAVED_MARK_MS);
    return () => clearTimeout(t);
  }, [status]);

  const revert = () => {
    setDraft(null);
    setNotice(null);
  };

  const send = async (value: string, confirmed: boolean) => {
    busy.current = true;
    setStatus("saving");
    const seen = { ids: entries.map((e) => e.id), seconds: cellSeconds(entries) };
    const r = await call(() => saveCellAction({ date, projectId, value, seen, confirmed }));
    busy.current = false;
    setStatus(r.ok ? "saved" : "idle");
    if (r.ok) {
      if (r.value.undoToken) onDeleted(r.value.undoToken);
    } else if (r.code === "confirm") setNotice({ kind: "ask", concerns: fromConcernsWire(r.concerns), takeFocus: mayTakeFocus() });
    else setNotice({ kind: "error", message: r.error });
  };

  /** Saves what was typed, if anything was. A value the rules refuse is answered here, without a request. */
  const commit = (confirmed = false) => {
    if (busy.current || draft === null) return;
    const plan = planCellEdit(entries, draft.text);
    setNotice(null);
    if (draft.text === saved || plan.kind === "none") return setDraft(null);
    if (plan.kind === "invalid") return setNotice({ kind: "error", message: plan.message });
    if (plan.kind === "refuse") {
      setDraft(null);
      return setNotice({ kind: "error", message: plan.message });
    }
    void send(draft.text, confirmed);
  };

  return {
    text: draft ? draft.text : saved,
    unsaved: draft !== null,
    type: (text: string) => setDraft({ text, base: version }),
    status,
    notice,
    dismiss: () => setNotice(null),
    revert,
    commit,
  };
}
