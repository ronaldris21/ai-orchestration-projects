"use client";

import { ChevronDown, UserMinus } from "lucide-react";
import { useRef, useState } from "react";
import { changeMemberRole, removeMemberAction, type ActionState } from "@/app/(app)/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Notice } from "@/components/ui/notice";
import { initials } from "@/app/(app)/team/people";

type Role = "owner" | "admin" | "member";
export type MemberRow = {
  userId: string;
  name: string;
  email: string;
  role: Role;
  you: boolean;
  /** What the viewer may do with this person; the server decides and checks again. */
  can: { changeRole: boolean; remove: boolean; self: boolean };
};

const ROLE = { owner: "Owner", admin: "Admin", member: "Member" } as const;
const ASSIGNABLE = [
  { role: "member", does: "Tracks time and sees their own reports." },
  { role: "admin", does: "Also manages the team and projects, and sees everyone's time." },
] as const;

type Ask = (request: ConfirmRequest) => void;
type Shared = { viewerRole: Role; workspaceName: string; onNotice: (notice: Notice) => void };

/** A confirm request that posts to a member action, then says what happened. */
function memberRequest(
  request: Omit<ConfirmRequest, "run">,
  fields: Record<string, string>,
  act: (previous: ActionState, form: FormData) => Promise<ActionState>,
  done: () => void,
): ConfirmRequest {
  return {
    ...request,
    run: async () => {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.set(key, value);
      const result = await act(undefined, form);
      if (result?.error) return result.error;
      done();
      return null;
    },
  };
}

export function MemberList({ members, ...shared }: Shared & { members: MemberRow[] }) {
  const [asking, setAsking] = useState<ConfirmRequest | null>(null);
  return (
    <>
      <ul className="divide-y">
        {members.map((member) => (
          <Member key={member.userId} member={member} ask={setAsking} {...shared} />
        ))}
      </ul>
      <ConfirmDialog request={asking} onClose={() => setAsking(null)} />
    </>
  );
}

function Member({ member, ask, viewerRole, workspaceName, onNotice }: Shared & { member: MemberRow; ask: Ask }) {
  const { userId, name, email, role, you, can } = member;
  const others = !can.self && role !== "owner";

  return (
    <li data-testid="member-row" data-item-id={userId} className="grid grid-cols-[auto_minmax(0,1fr)_auto_2.25rem] items-center gap-x-3 gap-y-2 px-4 py-2 text-sm @[640px]:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.3fr)_7rem_6rem]">
      <span aria-hidden className="row-span-2 flex size-8 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground @[640px]:row-span-1">
        {initials(name)}
      </span>
      <span className="flex min-w-0 items-center gap-2 font-medium">
        <span className="truncate" title={name}>
          {name}
        </span>
        {you && <Badge variant="accent">You</Badge>}
      </span>
      <span className="col-start-2 row-start-2 min-w-0 truncate text-muted-foreground @[640px]:col-start-3 @[640px]:row-start-1" title={email}>
        {email}
      </span>
      <span className="col-start-3 row-span-2 row-start-1 flex @[640px]:col-start-4 @[640px]:row-span-1">
        <RoleCell member={member} ask={ask} onNotice={onNotice} />
      </span>
      <span className="col-start-4 row-span-2 row-start-1 flex justify-end @[640px]:col-start-5 @[640px]:row-span-1">
        {others && can.remove && <RemoveButton member={member} ask={ask} workspaceName={workspaceName} onNotice={onNotice} />}
        {viewerRole === "admin" && role === "admin" && !you && <span className="text-xs whitespace-nowrap text-muted-foreground max-@[640px]:sr-only">Owner only</span>}
      </span>
      {can.self && <SelfActions userId={userId} workspaceName={workspaceName} ask={ask} onNotice={onNotice} />}
    </li>
  );
}

/** A role the viewer can change is its own control; one they can't is plain text. */
function RoleCell({ member, ask, onNotice }: { member: MemberRow; ask: Ask; onNotice: Shared["onNotice"] }) {
  if (member.can.changeRole && !member.can.self && member.role !== "owner") return <RoleControl member={member} ask={ask} onNotice={onNotice} />;
  return (
    <span data-testid="role-badge" className="px-2.5 text-muted-foreground">
      {ROLE[member.role]}
    </span>
  );
}

function RemoveButton({ member, ask, workspaceName, onNotice }: { member: MemberRow; ask: Ask; workspaceName: string; onNotice: Shared["onNotice"] }) {
  const { userId, name } = member;
  const askRemove = () =>
    ask(
      memberRequest(
        { title: `Remove ${name}?`, description: `They will lose access to ${workspaceName}. You can invite them again later.`, confirmLabel: "Remove member" },
        { userId },
        removeMemberAction,
        () => onNotice({ text: `${name} removed.`, focus: true }),
      ),
    );
  return (
    <Button type="button" variant="destructive" size="sm" aria-label={`Remove ${name}`} title="Remove from the team" onClick={askRemove} className="max-@[640px]:size-8 max-@[640px]:p-0">
      <UserMinus aria-hidden className="@[640px]:hidden" />
      <span className="max-@[640px]:sr-only">Remove</span>
    </Button>
  );
}

/** The one place a role shows and changes. Picking another asks before anything is saved. */
function RoleControl({ member, ask, onNotice }: { member: MemberRow; ask: Ask; onNotice: Shared["onNotice"] }) {
  const { userId, name, role } = member;
  const trigger = useRef<HTMLButtonElement>(null);

  function pick(next: string) {
    if (next === role) return;
    const as = next === "admin" ? "an admin" : "a member";
    ask(
      memberRequest(
        {
          title: `Make ${name} ${as}?`,
          description: next === "admin" ? "Admins invite and remove people, manage projects, and see everyone's time." : "They will only see their own time, and can no longer manage the team or projects.",
          confirmLabel: next === "admin" ? "Make admin" : "Make member",
          tone: "default",
        },
        { userId, role: next },
        changeMemberRole,
        () => onNotice({ text: `${name} is now ${as}.` }),
      ),
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger data-testid="role-badge" aria-label={`Role for ${name}: ${ROLE[role]}`} render={<Button ref={trigger} variant="outline" size="sm" className="w-24 justify-between" />}>
        {ROLE[role]}
        <ChevronDown aria-hidden className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64" finalFocus={trigger}>
        <DropdownMenuRadioGroup value={role} onValueChange={pick}>
          {ASSIGNABLE.map((option) => (
            <DropdownMenuRadioItem key={option.role} value={option.role} closeOnClick className="items-start py-2">
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{ROLE[option.role]}</span>
                <span className="text-xs text-muted-foreground">{option.does}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What admins can do to their own membership. */
function SelfActions({ userId, workspaceName, ask, onNotice }: { userId: string; workspaceName: string; ask: Ask; onNotice: Shared["onNotice"] }) {
  const stepDown = () =>
    ask(
      memberRequest(
        { title: "Step down to member?", description: "You'll no longer be able to manage the team. The owner or an admin can make you an admin again.", confirmLabel: "Step down" },
        { userId, role: "member" },
        changeMemberRole,
        () => onNotice({ text: "You're now a member.", focus: true }),
      ),
    );
  const leave = () =>
    ask(
      memberRequest(
        { title: `Leave ${workspaceName}?`, description: "You'll lose access to its time entries and reports until someone invites you again.", confirmLabel: "Leave workspace" },
        { userId },
        removeMemberAction,
        () => {},
      ),
    );
  return (
    <span className="col-span-full flex flex-wrap items-center justify-end gap-2">
      <Button type="button" variant="outline" size="sm" onClick={stepDown}>
        Step down to member
      </Button>
      <Button type="button" variant="destructive" size="sm" onClick={leave}>
        Leave workspace
      </Button>
    </span>
  );
}
