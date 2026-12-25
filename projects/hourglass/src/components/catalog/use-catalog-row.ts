"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { actionFailure, failureText } from "@/lib/action-failure";

type Result = { ok: true } | { ok: false; message: string };

/** What a row action does, for the sentence about one that got no answer (see `failureText`). */
export type ActionWords = { tried: string; done: string };

/**
 * A row action in flight: the pending flag and the one error line a refused or failed action leaves under the row's
 * name. A request that throws is answered here, so it never reaches the error screen and the row keeps what was typed.
 */
export function useRowAction() {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(words: ActionWords, action: () => Promise<Result>, onOk?: () => void) {
    startTransition(async () => {
      const r = await action().catch(async (e: unknown): Promise<Result> => ({ ok: false, message: failureText(await actionFailure(e), words) }));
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
      run({ tried: `rename ${name}`, done: `${name} was renamed` }, () => rename(draft), close);
    },
    cancel() {
      setDraft(name);
      close();
    },
  };
}

export type CatalogRow = ReturnType<typeof useCatalogRow>;
