"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useLayoutEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/input";

export type ConfirmRequest = {
  title: string;
  description: string;
  confirmLabel: string;
  /** Nothing is left to confirm: once the answer is in, only Cancel remains, and focus moves to it. */
  spent?: boolean;
  /** `destructive` (the default) paints the confirm button red; use `default` for an action that can be undone. */
  tone?: "destructive" | "default";
  errorTestId?: string;
  /** Resolves to a refusal message to show inside the dialog (it stays open), or null once the action is done. */
  run: () => Promise<string | null>;
  /** A second way to go ahead, between Cancel and the confirm button. */
  alternative?: { label: string; run: () => Promise<string | null> };
  /** Focus starts on the confirm button, so Enter is that answer. Only for a question that loses nothing. */
  focusConfirm?: boolean;
};

type Props = {
  /** The question to ask, or null while nothing is being asked. */
  request: ConfirmRequest | null;
  onClose: () => void;
  /** Where focus goes when the dialog closes; the default is the control that was focused when it opened. */
  returnFocus?: React.RefObject<HTMLElement | null>;
};

type Answer = "confirm" | "alternative";

type AnswersProps = {
  shown: ConfirmRequest | null;
  /** The confirm button has nothing left to do and is gone. */
  spent: boolean;
  /** The answer in flight: its button spins and the others wait. */
  running: Answer | null;
  onCancel: () => void;
  onAnswer: (answer: Answer) => void;
  cancelRef: React.Ref<HTMLButtonElement>;
  confirmRef: React.Ref<HTMLButtonElement>;
};

function Answers({ shown, spent, running, onCancel, onAnswer, cancelRef, confirmRef }: AnswersProps) {
  const waiting = running !== null;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button ref={cancelRef} variant="ghost" onClick={onCancel} disabled={waiting}>
        Cancel
      </Button>
      {shown?.alternative && (
        <Button data-alternative variant="outline" onClick={() => onAnswer("alternative")} pending={running === "alternative"} disabled={waiting}>
          {shown.alternative.label}
        </Button>
      )}
      {!spent && (
        <Button
          ref={confirmRef}
          variant={shown?.tone === "default" ? "default" : "destructive-solid"}
          onClick={() => onAnswer("confirm")}
          pending={running === "confirm"}
          disabled={waiting}
        >
          {shown?.confirmLabel}
        </Button>
      )}
    </div>
  );
}

function Question({ shown }: { shown: ConfirmRequest | null }) {
  return (
    <div className="flex flex-col gap-2">
      {/* Clear of the close button in the corner, which a title of one long word would run under. */}
      <DialogTitle className="pr-8">{shown?.title}</DialogTitle>
      {shown?.description && <DialogPrimitive.Description className="text-sm text-muted-foreground">{shown.description}</DialogPrimitive.Description>}
    </div>
  );
}

/**
 * Whether the confirm button goes now: nothing is left to confirm and the wait is over, so Cancel can take the focus.
 * The button that was pressed leaves and Cancel takes the focus within one commit. Base UI looks for a lost focus only
 * after that; if it finds one it moves focus to the popup, and does so again on the next frame, over any later focus().
 */
function useSpent(shown: ConfirmRequest | null, pending: boolean, cancel: React.RefObject<HTMLButtonElement | null>) {
  const spent = shown?.spent === true && !pending;
  useLayoutEffect(() => {
    if (spent) cancel.current?.focus();
  }, [spent, cancel]);
  return spent;
}

/** Asks before an action that is hard to take back. Focus starts on Cancel unless asked otherwise; Esc and the backdrop cancel. */
export function ConfirmDialog({ request, onClose, returnFocus }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  // Keep the last question while the dialog animates closed, so its text doesn't blank out.
  const [shown, setShown] = useState(request);
  if (request && request !== shown) setShown(request);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [answered, setAnswered] = useState<Answer>("confirm");
  const spent = useSpent(shown, pending, cancelRef);

  function close() {
    if (pending) return;
    setError(null);
    onClose();
  }

  function answer(chosen: Answer) {
    const run = chosen === "confirm" ? request?.run : request?.alternative?.run;
    if (!run) return;
    setAnswered(chosen);
    startTransition(async () => {
      const refusal = await run();
      if (refusal) setError(refusal);
      else {
        setError(null);
        onClose();
      }
    });
  }

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-sm wrap-anywhere has-data-alternative:max-w-md" initialFocus={shown?.focusConfirm ? confirmRef : cancelRef} finalFocus={returnFocus} aria-busy={pending || undefined}>
        <Question shown={shown} />
        <FormError message={error} testId={shown?.errorTestId} />
        <Answers shown={shown} spent={spent} running={pending ? answered : null} onCancel={close} onAnswer={answer} cancelRef={cancelRef} confirmRef={confirmRef} />
      </DialogContent>
    </Dialog>
  );
}
