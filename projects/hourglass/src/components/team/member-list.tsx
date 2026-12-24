"use client";

import { LogOut, UserMinus } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { initials } from "@/lib/initials";
import { RoleControl } from "./role-control";
import type { MemberRow } from "./types";
import type { MemberAsks } from "./use-member-asks";

/** The role control of the row beside this one, else the list's heading: somewhere visible once this row is gone. */
function neighborOf(userId: string): HTMLElement | null {
  const row = document.querySelector(`[data-item-id="${userId}"]`);
  const beside = row?.nextElementSibling ?? row?.previousElementSibling;
  return beside?.querySelector<HTMLElement>("button") ?? document.getElementById("members-heading");
}

function Exit({ member, asks }: { member: MemberRow; asks: MemberAsks }) {
  if (!member.canRemove) return null;
  const Icon = member.isYou ? LogOut : UserMinus;
  return (
    <Button
      type="button"
      variant="destructive"
      size="sm"
      aria-label={member.isYou ? "Leave workspace" : `Remove ${member.name}`}
      onClick={() => asks.remove(member, neighborOf(member.userId))}
      className="min-w-8"
    >
      <Icon aria-hidden className="@[640px]:hidden" />
      <span className="hidden @[640px]:inline">{member.isYou ? "Leave workspace" : "Remove"}</span>
    </Button>
  );
}

function Row({ member, asks }: { member: MemberRow; asks: MemberAsks }) {
  return (
    <li data-testid="member-row" data-item-id={member.userId} className="flex items-center gap-x-2 px-3 py-2 text-sm @[640px]:gap-x-4 @[640px]:px-4">
      <Avatar aria-hidden>
        <AvatarFallback className="text-xs font-medium">{initials(member.name)}</AvatarFallback>
      </Avatar>
      <div className="flex min-w-0 flex-1 flex-col @[820px]:grid @[820px]:grid-cols-2 @[820px]:items-center @[820px]:gap-4">
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <span className="line-clamp-2 min-w-0 break-words" title={member.name}>
            {member.name}
          </span>
          {member.isYou && <Badge variant="accent">You</Badge>}
        </span>
        <span className="min-w-0 truncate text-xs text-muted-foreground @[820px]:text-sm" title={member.email}>
          {member.email}
        </span>
      </div>
      <div className="w-24 shrink-0 @[640px]:w-36">
        <RoleControl member={member} onPick={(role, focus) => asks.role(member, role, focus)} />
      </div>
      <div className="flex w-8 shrink-0 justify-end @[640px]:w-32">
        <Exit member={member} asks={asks} />
      </div>
    </li>
  );
}

export function MemberList({ members, total, asks }: { members: readonly MemberRow[]; total: number; asks: MemberAsks }) {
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
      <div data-ux="data" className="@container overflow-hidden rounded-lg border bg-card shadow-xs">
        {members.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">No one matches that search.</p>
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
