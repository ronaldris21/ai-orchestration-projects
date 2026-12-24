"use client";

import { changeMemberRole, removeMemberAction } from "@/app/(app)/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { initials } from "@/lib/initials";
import type { Ask } from "./team-board";

export type Role = "owner" | "admin" | "member";
export type MemberView = { userId: string; name: string; email: string; role: Role; you: boolean; can: { changeRole: boolean; remove: boolean; self: boolean } };

export const ROLE_LABEL = { owner: "Owner", admin: "Admin", member: "Member" } as const;
export const ROLE_BADGE = { owner: "primary", admin: "accent", member: "neutral" } as const;

type RowProps = { member: MemberView; manage: boolean; workspaceName: string; ask: Ask; done: (text: string, rowGone?: boolean) => void };

type Act = (prev: undefined, form: FormData) => Promise<{ error?: string } | undefined>;

/** Runs a member action for `userId`, resolving to the refusal to show in the dialog, or null when it went through. */
async function run(act: Act, fields: Record<string, string>): Promise<string | null> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return (await act(undefined, form))?.error ?? null;
}

/** The one role control of a row: a select for those the viewer may change (it asks first), a badge otherwise. */
function RoleControl({ member, ask, done }: Pick<RowProps, "member" | "ask" | "done">) {
  const { userId, name, role, can } = member;
  if (!can.changeRole || can.self || role === "owner") {
    return (
      <Badge variant={ROLE_BADGE[role]} data-testid="role-badge">
        {ROLE_LABEL[role]}
      </Badge>
    );
  }
  const change = (next: string, from: HTMLElement) =>
    ask(
      {
        title: next === "admin" ? `Make ${name} an admin?` : `Make ${name} a member?`,
        description: next === "admin" ? "Admins manage clients, projects, tags and the team." : "They keep tracking time, and can no longer manage the workspace.",
        confirmLabel: "Change role",
        tone: "default",
        run: async () => {
          const refusal = await run(changeMemberRole, { userId, role: next });
          if (refusal === null) done(`${name} is now ${next === "admin" ? "an admin" : "a member"}.`);
          return refusal;
        },
      },
      from,
    );
  return (
    <NativeSelect aria-label={`Role for ${name}`} value={role} onChange={(e) => change(e.target.value, e.target)} className="h-8 w-28">
      <option value="member">Member</option>
      <option value="admin">Admin</option>
    </NativeSelect>
  );
}

/** Your own row, when you're an admin: stepping down and leaving. */
function SelfActions({ member, workspaceName, ask, done }: RowProps) {
  const { userId } = member;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={(e) =>
          ask(
            {
              title: "Step down to member?",
              description: "You'll no longer be able to manage the team. The owner or an admin can make you an admin again.",
              confirmLabel: "Step down",
              run: async () => {
                const refusal = await run(changeMemberRole, { userId, role: "member" });
                if (refusal === null) done("You are now a member.", true);
                return refusal;
              },
            },
            e.currentTarget,
          )
        }
      >
        Step down to member
      </Button>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        onClick={(e) =>
          ask(
            {
              title: `Leave ${workspaceName}?`,
              description: "You'll lose access to its time entries and reports until someone invites you again.",
              confirmLabel: "Leave workspace",
              run: () => run(removeMemberAction, { userId }),
            },
            e.currentTarget,
          )
        }
      >
        Leave workspace
      </Button>
    </>
  );
}

function RemoveButton({ member, workspaceName, ask, done }: RowProps) {
  const { userId, name } = member;
  return (
    <Button
      type="button"
      variant="destructive"
      size="sm"
      aria-label={`Remove ${name}`}
      onClick={(e) =>
        ask(
          {
            title: `Remove ${name}?`,
            description: `They will lose access to ${workspaceName}. You can invite them again later.`,
            confirmLabel: "Remove member",
            run: async () => {
              const refusal = await run(removeMemberAction, { userId });
              if (refusal === null) done(`Removed ${name}.`, true);
              return refusal;
            },
          },
          e.currentTarget,
        )
      }
    >
      Remove
    </Button>
  );
}

/** Why a manager has no control on a row. */
function reason({ member, manage }: RowProps): string | null {
  if (!manage || member.can.changeRole || member.can.remove) return null;
  return member.role === "owner" ? "Can't be changed or removed" : "Managed by the owner";
}

export function MemberRow(props: RowProps) {
  const { member } = props;
  const why = reason(props);
  return (
    <li
      data-testid="member-row"
      data-item-id={member.userId}
      className="grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-4 py-2 text-sm @[720px]:grid-cols-[2rem_minmax(0,1fr)_minmax(0,1.3fr)_7rem_minmax(5rem,auto)]"
    >
      <span aria-hidden className="row-span-2 flex size-8 items-center justify-center self-start rounded-full bg-accent text-xs font-medium text-accent-foreground @[720px]:row-span-1 @[720px]:self-center">
        {initials(member.name)}
      </span>
      <span className="min-w-0 truncate font-medium" title={member.name}>
        {member.name}
        {member.you && <span className="font-normal text-muted-foreground"> (you)</span>}
      </span>
      <span className="col-start-2 min-w-0 truncate text-muted-foreground @[720px]:col-start-3" title={member.email}>
        {member.email}
      </span>
      <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-2 @[720px]:contents">
        <div className="@[720px]:justify-self-start">
          <RoleControl {...props} />
        </div>
        <div className="flex flex-wrap items-center gap-2 @[720px]:justify-self-end">
          {member.can.self ? <SelfActions {...props} /> : member.can.remove && <RemoveButton {...props} />}
          {why && <span className="text-xs text-muted-foreground">{why}</span>}
        </div>
      </div>
    </li>
  );
}
