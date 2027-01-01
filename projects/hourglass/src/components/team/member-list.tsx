"use client";

import { MoreVertical } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn, QUIET_DANGER } from "@/lib/utils";
import { neighborOf } from "./neighbor";
import { NoMatch } from "./no-match";
import { RoleControl } from "./role-control";
import type { MemberRow } from "./types";
import type { MemberAsks } from "./use-member-asks";

function Exit({ member, asks }: { member: MemberRow; asks: MemberAsks }) {
  if (!member.canRemove) return null;
  const leave = () => asks.remove(member, neighborOf(member.userId, "members-heading"));
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={member.isYou ? "Leave workspace" : `Remove ${member.name}`}
        onClick={leave}
        className={cn(QUIET_DANGER, "hidden @[640px]:inline-flex")}
      >
        {member.isYou ? "Leave workspace" : "Remove"}
      </Button>
      {/* A destructive icon beside the role control is one slip away, so a narrow row keeps it in a menu. */}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`More actions for ${member.name}`} className="text-muted-foreground hover:text-foreground aria-expanded:text-foreground @[640px]:hidden" />}>
          <MoreVertical aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem variant="destructive" onClick={leave}>
            {member.isYou ? "Leave workspace" : "Remove from workspace"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

// Narrow: the name and the address take the row's width, and the role and the menu sit on a line under them. From 480px
// all of it is one line. The document order is the order on screen in both.
const ROW =
  "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-3 py-2 text-sm [grid-template-areas:'avatar_who_who'_'._role_exit'] @[480px]:grid-cols-[auto_minmax(0,1fr)_auto_auto] @[480px]:[grid-template-areas:'avatar_who_role_exit'] @[640px]:gap-x-4 @[640px]:px-4";

function Row({ member, asks }: { member: MemberRow; asks: MemberAsks }) {
  return (
    <li data-testid="member-row" data-item-id={member.userId} className={ROW}>
      <Avatar aria-hidden className="[grid-area:avatar]">
        <AvatarFallback className="text-xs font-medium">{member.initials}</AvatarFallback>
      </Avatar>
      <div className="flex min-w-0 flex-col [grid-area:who] @[820px]:grid @[820px]:grid-cols-2 @[820px]:items-center @[820px]:gap-4">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 font-medium">
          <span className="min-w-0 break-words">
            {member.name}
          </span>
          {member.isYou && <Badge variant="accent">You</Badge>}
        </span>
        <span className="min-w-0 text-xs text-muted-foreground wrap-anywhere @[820px]:text-sm">
          {member.email}
        </span>
      </div>
      <div className="w-24 [grid-area:role] @[640px]:w-36">
        <RoleControl member={member} onPick={(role, focus) => asks.role(member, role, focus)} />
      </div>
      <div className="flex w-8 justify-end justify-self-end [grid-area:exit] @[640px]:w-32">
        <Exit member={member} asks={asks} />
      </div>
    </li>
  );
}

type Props = { members: readonly MemberRow[]; total: number; query: string; onClear: () => void; asks: MemberAsks };

export function MemberList({ members, total, query, onClear, asks }: Props) {
  const noun = total === 1 ? "member" : "members";
  return (
    <section aria-labelledby="members-heading" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="members-heading" tabIndex={-1} className="rounded-sm text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
          Members
        </h2>
        <span aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
          {members.length === total ? `${total} ${noun}` : `${members.length} of ${total} ${noun}`}
        </span>
      </div>
      <div className="@container overflow-hidden rounded-lg border bg-card shadow-xs">
        {members.length === 0 ? (
          <NoMatch noun="members" query={query} onClear={onClear} />
        ) : (
          <ul className="divide-y">
            {members.map((m) => (
              <Row key={m.userId} member={m} asks={asks} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
