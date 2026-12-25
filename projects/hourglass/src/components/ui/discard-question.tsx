"use client";

import type { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

/**
 * Asks before typed text is thrown away. Give the Dialog `onOpenChange`, so that Escape, a click outside and the X ask,
 * show `DiscardQuestion` while `asking`, and report what is typed with `useTypedDraft`. A Cancel button that should ask
 * too takes `leave`.
 */
export function useDraftGuard(open: boolean, onClose: () => void) {
  const dirtyRef = useRef(false);
  const [asking, setAsking] = useState(false);
  // A new opening never starts with the question still up.
  if (!open && asking) setAsking(false);

  function onOpenChange(next: boolean, details: DialogPrimitive.Root.ChangeEventDetails) {
    if (next) return;
    if (!dirtyRef.current) return onClose();
    details.cancel();
    setAsking((up) => !up);
  }

  const leave = () => (dirtyRef.current ? setAsking(true) : onClose());

  return { dirtyRef, asking, keep: () => setAsking(false), leave, onOpenChange };
}

export type DraftGuard = ReturnType<typeof useDraftGuard>;

/** Tells the guard whether the form on screen holds anything worth asking about. */
export function useTypedDraft({ dirtyRef }: DraftGuard, typed: boolean) {
  useEffect(() => {
    dirtyRef.current = typed;
    return () => void (dirtyRef.current = false);
  }, [dirtyRef, typed]);
}

/** Takes the place of the form's buttons; the safe answer holds the focus. */
export function DiscardQuestion({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
      <p id={id} role="alert" className="mr-auto font-medium">
        Discard what you typed?
      </p>
      <Button type="button" variant="outline" autoFocus onClick={onKeep}>
        Keep editing
      </Button>
      <Button type="button" variant="destructive-solid" onClick={onDiscard}>
        Discard
      </Button>
    </div>
  );
}
