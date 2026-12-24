import type { Metadata } from "next";
import { createFormatter, displayPrefs } from "@/lib/format";
import { expiresIn } from "@/app/(app)/team/people";
import { localDate } from "@/lib/time";
import { getContext } from "@/server/context";
import { canManageTeam, memberActionsFor } from "@/server/roles";
import { getTeam } from "@/server/team";
import { TeamView } from "./team-view";

export const metadata: Metadata = { title: "Team" };

export default async function TeamPage() {
  const ctx = await getContext();
  const manage = canManageTeam(ctx.role);
  const { members, invites } = await getTeam(ctx);
  const fmt = createFormatter(displayPrefs(ctx.user));
  const now = new Date();

  return (
    <TeamView
      viewerRole={ctx.role}
      manage={manage}
      workspaceName={ctx.workspace.name}
      members={members.map((m) => ({
        userId: m.userId,
        name: m.name,
        email: m.email,
        role: m.role,
        you: m.userId === ctx.user.id,
        can: memberActionsFor({ id: ctx.user.id, role: ctx.role }, m),
      }))}
      invites={
        manage
          ? invites.map((i) => ({
              id: i.id,
              email: i.email,
              role: i.role,
              token: i.token,
              expires: expiresIn(i.expiresAt, now),
              expiresOn: fmt.date(localDate(i.expiresAt, fmt.timeZone), { year: true }),
            }))
          : []
      }
    />
  );
}
