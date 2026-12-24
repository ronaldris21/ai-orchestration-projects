"use client";

import { MoreVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useFormat } from "@/lib/format/provider";
import { localDate } from "@/lib/time";
import { cn, QUIET_DANGER } from "@/lib/utils";
import { CopyLink } from "./copy-link";
import { ROLE_LABEL, type InviteRow } from "./types";
import type { MemberAsks } from "./use-member-asks";

// Narrow: the email and the revoke menu on one line; the role, the expiry and Copy link on the next. From 820px the
// role and Revoke take the widths of the members' role and Remove columns, so each lines up with the list above.
const ROW =
  "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1.5 gap-y-1 px-3 py-2 text-sm [grid-template-areas:'email_email_revoke'_'role_expiry_copy'] @[640px]:px-4 @[820px]:grid-cols-[minmax(0,1fr)_auto_auto_9rem_8rem] @[820px]:gap-x-4 @[820px]:[grid-template-areas:'email_expiry_copy_role_revoke']";
const META = "text-xs text-muted-foreground @[640px]:text-sm";

function Revoke({ invite, asks }: { invite: InviteRow; asks: MemberAsks }) {
  const revoke = () => asks.revoke(invite, document.getElementById("members-heading"));
  return (
    <div className="justify-self-end [grid-area:revoke]">
      <Button type="button" variant="ghost" size="sm" aria-label={`Revoke the invite for ${invite.email}`} onClick={revoke} className={cn(QUIET_DANGER, "hidden @[640px]:inline-flex")}>
        Revoke
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`More actions for ${invite.email}`} className="text-muted-foreground hover:text-foreground aria-expanded:text-foreground @[640px]:hidden" />}>
          <MoreVertical aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem variant="destructive" onClick={revoke}>
            Revoke invite
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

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
            <span className="min-w-0 font-medium wrap-anywhere [grid-area:email]">{invite.email}</span>
            <span className={cn(META, "[grid-area:role] after:content-['_·'] @[820px]:pl-2.5 @[820px]:after:content-none")}>{ROLE_LABEL[invite.role]}</span>
            <span className={cn(META, "min-w-0 [grid-area:expiry]")}>Expires {fmt.date(localDate(new Date(invite.expiresAt), fmt.timeZone), { weekday: true })}</span>
            <div className="flex flex-wrap justify-end gap-2 [grid-area:copy]">
              <CopyLink token={invite.token} email={invite.email} onCopied={say} />
            </div>
            <Revoke invite={invite} asks={asks} />
          </li>
        ))}
      </ul>
    </section>
  );
}
