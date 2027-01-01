"use client";

import { useState, useTransition } from "react";
import { attempt } from "@/lib/action-failure";

export type Result = { ok: true } | { ok: false; message: string };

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
      const r = await attempt(action, words, (message): Result => ({ ok: false, message }));
      if (r.ok) {
        setError(null);
        onOk?.();
      } else setError(r.message);
    });
  }

  return { error, setError, pending, run };
}
