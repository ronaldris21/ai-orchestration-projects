"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/input";

export type ConfirmRequest = {
  title: string;
  description: string;
  confirmLabel: string;
  /** `destructive` (the default) paints the confirm button red; use `default` for an action that can be undone. */
  tone?: "destructive" | "default";
  errorTestId?: string;
  /** Resolves to a refusal message to show inside the dialog (it stays open), or null once the action is done. */
  run: () => Promise<string | null>;
};

type Props = {
  /** The question to ask, or null while nothing is being asked. */
  request: ConfirmRequest | null;
  onClose: () => void;
  /** Where focus goes when the dialog closes; the default is the control that was focused when it opened. */
  returnFocus?: React.RefObject<HTMLElement | null>;
};

/** Asks before an action that is hard to take back. Focus starts on Cancel; Esc and the backdrop cancel. */
export function ConfirmDialog({ request, onClose, returnFocus }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Keep the last question while the dialog animates closed, so its text doesn't blank out.
  const [shown, setShown] = useState(request);
  if (request && request !== shown) setShown(request);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function close() {
    if (pending) return;
    setError(null);
    onClose();
  }

  function confirm() {
    if (!request) return;
    startTransition(async () => {
      const refusal = await request.run();
      if (refusal) setError(refusal);
      else {
        setError(null);
        onClose();
      }
    });
  }

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-sm" initialFocus={cancelRef} finalFocus={returnFocus} aria-busy={pending || undefined}>
        <div className="flex flex-col gap-2">
          <DialogTitle>{shown?.title}</DialogTitle>
          <DialogPrimitive.Description className="text-sm text-muted-foreground">{shown?.description}</DialogPrimitive.Description>
        </div>
        <FormError message={error} testId={shown?.errorTestId} />
        <div className="flex justify-end gap-2">
          <Button ref={cancelRef} variant="ghost" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button variant={shown?.tone === "default" ? "default" : "destructive-solid"} onClick={confirm} pending={pending}>
            {shown?.confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
