"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FormError, Input, Label } from "@/components/ui/input";
import { collapseName } from "@/lib/names";

type Props = {
  open: boolean;
  onClose: () => void;
  title: string;
  /** What goes ahead once it is confirmed. */
  children: React.ReactNode;
  /** The text to type, in the same case. */
  expected: string;
  inputLabel: string;
  confirmLabel: string;
  /** Gets what was typed. Resolves to a refusal to show inside the dialog (it stays open), or null once the action is done. */
  run: (typed: string) => Promise<string | null>;
};

/** Asks before an action that takes a lot with it: the button works once `expected` is typed. Esc and the backdrop cancel. */
export function TypedConfirmDialog({ open, onClose, title, children, expected, inputLabel, confirmLabel, run }: Props) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const matches = collapseName(typed) === collapseName(expected);

  function leave() {
    setTyped("");
    setError(null);
    onClose();
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!matches || pending) return;
    startTransition(async () => {
      const refusal = await run(typed);
      if (refusal) setError(refusal);
      else leave();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && leave()}>
      <DialogContent className="wrap-anywhere" initialFocus={inputRef} aria-busy={pending || undefined}>
        <div className="flex flex-col gap-2">
          <DialogTitle className="pr-8">{title}</DialogTitle>
          <DialogPrimitive.Description className="text-sm text-muted-foreground">{children}</DialogPrimitive.Description>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{inputLabel}</Label>
            <p id={`${id}-expected`} className="rounded-md bg-muted px-3 py-1.5 text-sm">
              {expected}
            </p>
            <Input
              ref={inputRef}
              id={id}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              readOnly={pending}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-describedby={`${id}-expected`}
            />
          </div>
          <FormError message={error} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={leave} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive-solid" pending={pending} disabled={!matches}>
              {confirmLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
