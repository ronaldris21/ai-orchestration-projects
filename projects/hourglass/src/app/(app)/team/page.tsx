import type { Metadata } from "next";
import { TeamView } from "@/components/team/team-view";
import type { MemberRow } from "@/components/team/types";
import { getContext, type Context } from "@/server/context";
import type { Member } from "@/server/members";
import { canManageTeam, MEMBER_CHANGE_MESSAGES, memberActionsFor } from "@/server/roles";
import { getTeam } from "@/server/team";

export const metadata: Metadata = { title: "Team" };

/** Why a manager gets no controls on this person. */
function whyNot(ctx: Context, member: Member): string | null {
  if (!canManageTeam(ctx.role) || member.userId === ctx.user.id) return null;
  if (member.role === "owner") return "Can't be changed";
  return ctx.role === "admin" && member.role === "admin" ? "Owner manages" : null;
}

function rowOf(ctx: Context, member: Member): MemberRow {
  const can = memberActionsFor({ id: ctx.user.id, role: ctx.role }, member);
  return { ...member, isYou: member.userId === ctx.user.id, canChangeRole: can.changeRole, canRemove: can.remove, why: whyNot(ctx, member) };
}

function noteFor(role: Context["role"]): string | null {
  if (!canManageTeam(role)) return "Only workspace owners and admins can invite or change members.";
  return role === "admin" ? MEMBER_CHANGE_MESSAGES.admin_peer : null;
}

export default async function TeamPage() {
  const ctx = await getContext();
  const { members, invites } = await getTeam(ctx);
  return (
    <TeamView
      members={members.map((m) => rowOf(ctx, m))}
      invites={invites.map((i) => ({ ...i, expiresAt: i.expiresAt.toISOString() }))}
      workspaceName={ctx.workspace.name}
      manage={canManageTeam(ctx.role)}
      note={noteFor(ctx.role)}
    />
  );
}
