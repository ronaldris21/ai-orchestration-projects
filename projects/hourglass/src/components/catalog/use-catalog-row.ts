"use client";

import { useEffect, useRef, useState } from "react";
import { useRowAction, type ActionWords, type Result } from "@/components/ui/use-row-action";

export { useRowAction, type ActionWords };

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
