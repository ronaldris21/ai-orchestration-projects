import type { Metadata } from "next";
import { createFormatter, displayPrefs } from "@/lib/format";
import { localDate } from "@/lib/time";
import { getContext } from "@/server/context";
import { canManageTeam, memberActionsFor } from "@/server/roles";
import { getTeam } from "@/server/team";
import { TeamView } from "./team-view";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  const ctx = await getContext();
  const { members, invites } = await getTeam(ctx);
  const fmt = createFormatter(displayPrefs(ctx.user));
  const actor = { id: ctx.user.id, role: ctx.role };

  return (
    <TeamView
      role={ctx.role}
      manage={canManageTeam(ctx.role)}
      workspaceName={ctx.workspace.name}
      members={members.map((m) => ({ ...m, you: m.userId === ctx.user.id, can: memberActionsFor(actor, m) }))}
      invites={invites.map((i) => ({
        id: i.id,
        email: i.email,
        role: i.role,
        token: i.token,
        expires: fmt.date(localDate(i.expiresAt, ctx.user.timezone)),
      }))}
    />
  );
}
