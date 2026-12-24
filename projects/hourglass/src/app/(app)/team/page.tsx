import type { Metadata } from "next";
import { TeamView } from "@/components/team/team-view";
import { createFormatter, displayPrefs } from "@/lib/format";
import { localDate } from "@/lib/time";
import { getContext } from "@/server/context";
import { canManageTeam, MEMBER_CHANGE_MESSAGES, memberActionsFor } from "@/server/roles";
import { getTeam } from "@/server/team";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  const ctx = await getContext();
  const manage = canManageTeam(ctx.role);
  const { members, invites } = await getTeam(ctx);
  const fmt = createFormatter(displayPrefs(ctx.user));
  const actor = { id: ctx.user.id, role: ctx.role };

  return (
    <TeamView
      canManage={manage}
      adminNote={ctx.role === "admin" ? MEMBER_CHANGE_MESSAGES.admin_peer : null}
      workspaceName={ctx.workspace.name}
      members={members.map((m) => {
        const can = memberActionsFor(actor, m);
        const self = m.userId === ctx.user.id;
        const reason = !manage || self ? null : m.role === "owner" ? "The owner's role can't change" : can.changeRole || can.remove ? null : "Only the owner manages admins";
        return { userId: m.userId, name: m.name, email: m.email, role: m.role, self, canChangeRole: can.changeRole, canRemove: can.remove, reason };
      })}
      invites={invites.map((i) => ({ id: i.id, email: i.email, role: i.role, token: i.token, expires: fmt.date(localDate(i.expiresAt, ctx.user.timezone)) }))}
    />
  );
}
