"use client";

import { revokeInviteAction } from "@/app/(app)/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyLink } from "./copy-link";
import { ROLE_BADGE, ROLE_LABEL, type Role } from "./member-row";
import type { Ask } from "./team-board";

export type InviteView = { id: string; email: string; role: Role; token: string; expires: string };

type Props = { invites: InviteView[]; ask: Ask; done: (text: string, rowGone?: boolean) => void };

function revoke({ id, email }: InviteView, from: HTMLElement, { ask, done }: Pick<Props, "ask" | "done">) {
  ask(
    {
      title: "Revoke this invite?",
      description: `The link sent to ${email} stops working.`,
      confirmLabel: "Revoke invite",
      run: async () => {
        const form = new FormData();
        form.set("inviteId", id);
        await revokeInviteAction(form);
        done(`Revoked the invite for ${email}.`, true);
        return null;
      },
    },
    from,
  );
}

/** Who has been asked in and hasn't joined: their role, when the link expires, copy and revoke. */
export function PendingInvites({ invites, ask, done }: Props) {
  return (
    <section aria-labelledby="invites-heading" className="flex flex-col gap-2">
      <h2 id="invites-heading" className="text-base font-semibold">
        Pending invites
      </h2>
      <ul className="divide-y overflow-hidden rounded-lg border bg-card shadow-xs">
        {invites.map((invite) => (
          <li key={invite.id} data-testid="invite-row" data-item-id={invite.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-sm">
            <span id={`invite-${invite.id}`} className="min-w-0 basis-full truncate font-medium sm:flex-1 sm:basis-0" title={invite.email}>
              {invite.email}
            </span>
            <Badge variant={ROLE_BADGE[invite.role]}>{ROLE_LABEL[invite.role]}</Badge>
            <span className="text-xs text-muted-foreground tabular-nums sm:w-36">Expires {invite.expires}</span>
            <span className="ml-auto flex flex-wrap items-center justify-end gap-2 sm:ml-0">
              <CopyLink token={invite.token} describedBy={`invite-${invite.id}`} />
              <Button type="button" variant="destructive" size="sm" aria-describedby={`invite-${invite.id}`} onClick={(e) => revoke(invite, e.currentTarget, { ask, done })}>
                Revoke
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
