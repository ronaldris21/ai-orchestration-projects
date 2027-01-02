import type { Metadata } from "next";
import { z } from "zod";
import { TeamView } from "@/components/team/team-view";
import type { MemberRow } from "@/components/team/types";
import { initials } from "@/lib/initials";
import { teamTab } from "@/lib/team-list";
import { getContext, type Context } from "@/server/context";
import type { PendingInvite } from "@/server/invites";
import type { Member } from "@/server/members";
import { canManageTeam, MEMBER_CHANGE_MESSAGES, memberActionsFor } from "@/server/roles";
import { getTeam } from "@/server/team";

export const metadata: Metadata = { title: "Team" };

/** Anything else in the address, a repeated `tab` included, is the members. */
const askedTab = z.literal("invites");

/** Why a manager gets no controls on this person. */
function whyNot(ctx: Context, member: Member): string | null {
  if (!canManageTeam(ctx.role) || member.userId === ctx.user.id) return null;
  if (member.role === "owner") return "Can't be changed";
  return ctx.role === "admin" && member.role === "admin" ? "Owner manages" : null;
}

function rowOf(ctx: Context, member: Member, invites: PendingInvite[]): MemberRow {
  const can = memberActionsFor({ id: ctx.user.id, role: ctx.role }, member);
  return {
    ...member,
    initials: initials(member.name),
    isYou: member.userId === ctx.user.id,
    canChangeRole: can.changeRole,
    canRemove: can.remove,
    why: whyNot(ctx, member),
    sentInvites: invites.filter((i) => i.valid && i.senderId === member.userId).length,
  };
}

function noteFor(role: Context["role"]): string | null {
  if (!canManageTeam(role)) return "Only workspace owners and admins can invite or change members.";
  return role === "admin" ? MEMBER_CHANGE_MESSAGES.admin_peer : null;
}

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const ctx = await getContext();
  const manage = canManageTeam(ctx.role);
  const { tab } = await searchParams;
  const { members, invites } = await getTeam(ctx);
  return (
    <TeamView
      tab={teamTab(askedTab.safeParse(tab).data, manage)}
      members={members.map((m) => rowOf(ctx, m, invites))}
      invites={invites.map(({ id, email, role, token, expiresAt, valid, senderName }) => ({ id, email, role, token, expiresAt: expiresAt.toISOString(), valid, senderName }))}
      workspaceName={ctx.workspace.name}
      manage={manage}
      note={noteFor(ctx.role)}
    />
  );
}
