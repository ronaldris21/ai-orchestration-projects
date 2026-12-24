"use client";

import { CircleCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CopyLink, useInviteLink } from "./copy-link";
import type { Invited } from "./invite-form";

/** What a new invite leaves on the page: that it was made, and its link to send. */
export function InviteResult({ invite, onCopied, onDismiss }: { invite: Invited; onCopied: (message: string) => void; onDismiss: () => void }) {
  const link = useInviteLink(invite.token);
  return (
    <div role="status" className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm shadow-xs">
      <div className="flex items-center gap-2">
        <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
        <p className="min-w-0 flex-1">{invite.message}</p>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={onDismiss}>
          <X />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <code data-testid="invite-link" className="min-w-0 flex-1 basis-60 rounded-md bg-muted px-2 py-1.5 text-xs break-all select-all">
          {link}
        </code>
        <CopyLink token={invite.token} email={invite.email} onCopied={onCopied} />
      </div>
    </div>
  );
}
