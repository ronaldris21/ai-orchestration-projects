"use client";

import { useState } from "react";
import { revokeInviteAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import type { Notice } from "@/components/ui/notice";
import { CopyLink } from "./copy-link";

export type InviteRow = { id: string; email: string; role: "owner" | "admin" | "member"; token: string; expires: string; expiresOn: string };

const ROLE = { owner: "Owner", admin: "Admin", member: "Member" } as const;

type Props = { invites: InviteRow[]; onNotice: (notice: Notice) => void };

/** Invites waiting to be accepted: who, as what, until when, and the two things to do with one. */
export function InviteList({ invites, onNotice }: Props) {
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);

  const askRevoke = (invite: InviteRow) =>
    setAsking({
      title: `Revoke the invite for ${invite.email}?`,
      description: "Its link stops working. You can invite them again later.",
      confirmLabel: "Revoke invite",
      run: async () => {
        const form = new FormData();
        form.set("inviteId", invite.id);
        await revokeInviteAction(form);
        onNotice({ text: `Invite for ${invite.email} revoked.`, focus: true });
        return null;
      },
    });

  return (
    <section aria-labelledby="invites-heading" className="flex flex-col gap-2">
      <h2 id="invites-heading" className="text-base font-semibold">
        Pending invites
      </h2>
      <ul className="@container divide-y overflow-hidden rounded-lg border bg-card shadow-xs">
        {invites.map((invite) => (
          <li key={invite.id} data-testid="invite-row" data-item-id={invite.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm">
            <span className="min-w-0 basis-full truncate font-medium @[640px]:basis-0 @[640px]:grow" title={invite.email}>
              {invite.email}
            </span>
            <span className="w-16 shrink-0 text-muted-foreground">{ROLE[invite.role]}</span>
            <span className="grow text-muted-foreground tabular-nums @[640px]:w-32 @[640px]:grow-0" title={invite.expiresOn}>
              {invite.expires}
            </span>
            <span className="flex flex-wrap items-center justify-end gap-2">
              <CopyLink token={invite.token} email={invite.email} />
              <Button type="button" variant="destructive" size="sm" aria-label={`Revoke invite for ${invite.email}`} onClick={() => askRevoke(invite)}>
                Revoke
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} />
    </section>
  );
}
