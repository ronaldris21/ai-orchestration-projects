"use client";

import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import { localDate } from "@/lib/time";
import { cn, QUIET_DANGER } from "@/lib/utils";
import { CopyLink } from "./copy-link";
import { ROLE_LABEL, type InviteRow } from "./types";
import type { MemberAsks } from "./use-member-asks";

// Narrow: the email and Revoke on one line, the role, expiry and Copy link on the next. Wide: one row.
const ROW = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2 text-sm [grid-template-areas:'email_revoke'_'meta_copy'] @[640px]:flex @[640px]:px-4";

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
          <li key={invite.id} data-testid="invite-row" data-item-id={invite.id} className={ROW}>
            <span className="min-w-0 truncate font-medium [grid-area:email] @[640px]:flex-1" title={invite.email}>
              {invite.email}
            </span>
            <span className="min-w-0 text-xs text-muted-foreground [grid-area:meta] @[640px]:text-sm">
              {ROLE_LABEL[invite.role]} · Expires {fmt.date(localDate(new Date(invite.expiresAt), fmt.timeZone), { weekday: true })}
            </span>
            <div className="flex flex-wrap justify-end gap-2 [grid-area:copy]">
              <CopyLink token={invite.token} email={invite.email} onCopied={say} />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Revoke the invite for ${invite.email}`}
              onClick={() => asks.revoke(invite, document.getElementById("members-heading"))}
              className={cn(QUIET_DANGER, "justify-self-end [grid-area:revoke] max-sm:size-8 max-sm:px-0")}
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
