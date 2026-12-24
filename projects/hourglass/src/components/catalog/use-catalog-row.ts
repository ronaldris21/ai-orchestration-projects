"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

type Result = { ok: true } | { ok: false; message: string };

/** The action's own answer, or a refusal when the request itself failed, so the row keeps what was typed. */
async function answer(action: () => Promise<Result>): Promise<Result> {
  try {
    return await action();
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false, message: "That did not work. Check your connection and try again." };
  }
}

/** A row action in flight: the pending flag and the one error line a refused action leaves under the row's name. */
export function useRowAction() {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<Result>, onOk?: () => void) {
    startTransition(async () => {
      const r = await answer(action);
      if (r.ok) {
        setError(null);
        onOk?.();
      } else setError(r.message);
    });
  }

  return { error, setError, pending, run };
}

/** State shared by a Clients or Tags row: inline rename on top of useRowAction, and focus handling. */
export function useCatalogRow(name: string, rename: (draft: string) => Promise<Result>) {
  const { error, setError, pending, run } = useRowAction();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const refocus = useRef(false);
  const pencilRef = useRef<HTMLButtonElement>(null);

  // The pencil is not rendered while editing, so focus goes back to it once it is.
  useEffect(() => {
    if (refocus.current && !editing) {
      pencilRef.current?.focus();
      refocus.current = false;
    }
  }, [editing]);

  function close() {
    setEditing(false);
    setError(null);
    refocus.current = true;
  }

  return {
    editing,
    draft,
    error,
    pending,
    pencilRef,
    run,
    start() {
      setDraft(name);
      setEditing(true);
    },
    change(value: string) {
      setDraft(value);
      setError(null);
    },
    save() {
      if (draft.trim() === name) return close();
      run(() => rename(draft), close);
    },
    cancel() {
      setDraft(name);
      close();
    },
  };
}

export type CatalogRow = ReturnType<typeof useCatalogRow>;
