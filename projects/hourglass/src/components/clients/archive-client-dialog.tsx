"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export type ArchiveTarget = { id: string; name: string; activeProjects: number };

type Props = {
  client: ArchiveTarget | null;
  /** Resolves to a refusal message to show inside the dialog, or null once the client is archived. */
  onConfirm: (client: ArchiveTarget) => Promise<string | null>;
  onClose: () => void;
};

function activeProjects(n: number): string {
  return `${n} active project${n === 1 ? "" : "s"}`;
}

/** Asks before archiving a client that still has active projects, which are archived with it. */
export function ArchiveClientDialog({ client, onConfirm, onClose }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Keep the last client while the dialog animates closed, so its text doesn't blank out.
  const [target, setTarget] = useState(client);
  if (client && client !== target) setTarget(client);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function close() {
    if (pending) return;
    setError(null);
    onClose();
  }

  function confirm() {
    if (!client) return;
    startTransition(async () => {
      const refusal = await onConfirm(client);
      if (refusal) setError(refusal);
      else {
        setError(null);
        onClose();
      }
    });
  }

  return (
    <Dialog open={client !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-sm" initialFocus={cancelRef} aria-busy={pending || undefined}>
        <div className="flex flex-col gap-2">
          <DialogTitle>{target ? `Archive "${target.name}"?` : "Archive client?"}</DialogTitle>
          <DialogPrimitive.Description className="text-sm text-muted-foreground">
            {target && `${target.name} has ${activeProjects(target.activeProjects)}. Archiving the client archives them too. Time entries are not changed, and you can undo this right after.`}
          </DialogPrimitive.Description>
        </div>
        {error && (
          <p role="alert" data-testid="archive-client-error" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button ref={cancelRef} variant="ghost" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={confirm} disabled={pending}>
            Archive client and projects
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
