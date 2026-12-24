"use client";

import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import { localDate } from "@/lib/time";
import { CopyLink } from "./copy-link";
import { ROLE_LABEL, type InviteRow } from "./types";
import type { MemberAsks } from "./use-member-asks";

export function InviteList({ invites, asks, say }: { invites: readonly InviteRow[]; asks: MemberAsks; say: (message: string) => void }) {
  const fmt = useFormat();
  return (
    <section aria-labelledby="invites-heading" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="invites-heading" className="text-sm font-semibold">
          Pending invites
        </h2>
        <span className="text-sm text-muted-foreground tabular-nums">
          {invites.length} {invites.length === 1 ? "invite" : "invites"}
        </span>
      </div>
      <ul className="@container divide-y overflow-hidden rounded-lg border bg-card shadow-xs">
        {invites.map((invite) => (
          <li key={invite.id} data-testid="invite-row" data-item-id={invite.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm @[640px]:px-4">
            <span className="min-w-0 flex-1 basis-full truncate font-medium @[640px]:basis-0" title={invite.email}>
              {invite.email}
            </span>
            <span className="mr-auto text-xs text-muted-foreground @[640px]:mr-0 @[640px]:text-sm">
              {ROLE_LABEL[invite.role]} · Expires {fmt.date(localDate(new Date(invite.expiresAt), fmt.timeZone), { weekday: true })}
            </span>
            <CopyLink token={invite.token} email={invite.email} onCopied={say} />
            <Button
              type="button"
              variant="destructive"
              size="sm"
              aria-label={`Revoke the invite for ${invite.email}`}
              onClick={() => asks.revoke(invite, document.getElementById("members-heading"))}
              className="max-sm:size-8 max-sm:px-0"
            >
              <Trash2 aria-hidden className="sm:hidden" />
              <span className="max-sm:sr-only">Revoke</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
