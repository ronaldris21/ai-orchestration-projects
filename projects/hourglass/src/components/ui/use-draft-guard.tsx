"use client";

import { useCallback, useRef, useState } from "react";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";

/**
 * Keeps Escape, the backdrop and the close button from throwing typed text away: while the form says it is dirty,
 * closing asks first. Give `onOpenChange` to the Dialog and render `question` inside it, so the two stack.
 */
export function useDraftGuard(onOpenChange: (open: boolean) => void) {
  const dirty = useRef(false);
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  const setDirty = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);

  function close() {
    dirty.current = false;
    onOpenChange(false);
  }

  function change(open: boolean) {
    if (open) return onOpenChange(true);
    if (!dirty.current) return close();
    setAsking({
      title: "Discard your changes?",
      description: "What you typed here has not been saved.",
      confirmLabel: "Discard",
      run: async () => {
        close();
        return null;
      },
    });
  }

  return { onOpenChange: change, close, setDirty, question: <ConfirmDialog request={asking} onClose={() => setAsking(null)} /> };
}
